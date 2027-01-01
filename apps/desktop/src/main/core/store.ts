/**
 * JSON persistence. Every collection is a small JSON file written atomically (`writeFileAtomic`: flushed to disk, then
 * renamed over the old one, the version before kept as `.bak` for `readJson` to fall back on), debounced so bursts of
 * updates coalesce into one write. Threads keep an index (threads.json)
 * plus one file per thread (threads/<id>.json = {thread, messages, archive}) loaded lazily.
 *
 * A thread can run for a long time (older versions kept one per bot for good). To keep each save small, a thread file only
 * holds its recent messages: once it passes `hotMax` messages or `hotMaxBytes`, the oldest settled ones move into an
 * immutable chunk (threads/<id>.archive/<n>.json, listed in `archive` with its time range), read back lazily and
 * only for the pages that need it (`page`). Files from older versions simply have no archive yet.
 */
import { closeSync, copyFileSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Bot, Channel, LibraryFolder, ChannelRequest, FileAttachment, Messenger, Group, Message, Routine, Settings, Thread, Device, PushRegistration } from '@appubot/protocol';
import { APPUBOT_AI_PROVIDER_ID, LEVEL_MODE_ID, BotSchema, LibraryFolderSchema, GroupSchema, SettingsSchema, ThreadSchema, MessageSchema, chatPreview, creditModelAllowed, shownPreview, stripCitations, tidyVoiceSettings } from '@appubot/protocol';
import { providerModes, toOfferedMode } from '@appubot/agent-runtime';
import { compareMessages, historyPage, isMemoryNoticePart, isOldThreadLine, type HistoryPageOptions } from '@appubot/chat-core';
import type { ProviderSpec } from '@appubot/agent-runtime';
import type { Logger } from './util';
import { silentLogger } from './util';
import { followsOf, moveToAsk } from './services/globalDefaults';

let tmpCounter = 0;
/**
 * Windows: replacing a file fails for a moment while another program has it open (an antivirus scan, the indexer, an
 * editor): try again shortly before giving up.
 */
function renameRetrying(from: string, to: string): void {
  for (let attempt = 0; ; attempt++) {
    try { renameSync(from, to); return; } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || attempt >= 8 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) {
        try { rmSync(from, { force: true }); } catch { /* left behind */ }
        throw e;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15 * (attempt + 1));
    }
  }
}

/**
 * Folders whose files are written only while `check()` says the folder is the right one (AppuBot Cloud's system
 * folder, `CorePaths.systemDir`: made by root at boot, so a write never makes it again, and never writes into
 * something else put in its place). A write there while `check()` is false throws (a `JsonFile` tries again later).
 */
const writeGuards: { dir: string; check: () => boolean }[] = [];
export function guardWrites(dir: string, check: () => boolean): () => void {
  const g = { dir: dir.replace(/\/+$/, ''), check };
  writeGuards.push(g);
  return () => { const i = writeGuards.indexOf(g); if (i >= 0) writeGuards.splice(i, 1); };
}
function guardOf(path: string): { dir: string; check: () => boolean } | undefined {
  return writeGuards.find((g) => path.startsWith(`${g.dir}/`));
}

/** the folder's entries are on disk (a rename lasts through a power cut); Windows has no such flush for a folder */
function syncDir(dir: string): void {
  if (process.platform === 'win32') return;
  let fd: number | undefined;
  try { fd = openSync(dir, 'r'); fsyncSync(fd); } catch { /* a file system that can't: the file itself is on disk */ } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** `path` as it is now becomes `<path>.bak` too (a second name for the same file where the disk allows, else a copy) */
function keepBackup(path: string): void {
  // none yet, or set aside as unreadable: the backup there stays
  if (!existsSync(path)) return;
  const bak = `${path}.bak`;
  try {
    rmSync(bak, { force: true });
    linkSync(path, bak);
  } catch {
    try { copyFileSync(path, bak); } catch { /* the write matters more than its backup */ }
  }
}

/**
 * Writes `path` so that a crash or power cut at any moment leaves the old file or the new one whole, never part of one:
 * the data goes to a temporary file flushed to disk, which is renamed over `path`, and the folder is flushed so the
 * rename lasts too. `backup` keeps the version it replaces as `<path>.bak`, which `readJson` reads when `path` turns
 * out torn or corrupt. `mode` applies to the new file (0o600 keeps secrets readable by the user only).
 */
export function writeFileAtomic(path: string, data: string | Uint8Array, mode?: number, backup = false): void {
  const guard = guardOf(path);
  if (guard) {
    if (!guard.check()) throw new Error(`${guard.dir} is not available for writing`);
  } else mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${++tmpCounter}.tmp`;
  const fd = openSync(tmp, 'w', mode ?? 0o666);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } catch (e) {
    closeSync(fd);
    rmSync(tmp, { force: true });
    throw e;
  }
  closeSync(fd);
  if (backup) keepBackup(path);
  renameRetrying(tmp, path);
  syncDir(dirname(path));
}

/** what the store leaves beside a file of its own (`.bak`, `.corrupt-<time>`, a write's `.tmp`): never data in itself */
export function isStoreSidecar(name: string): boolean {
  return /\.(?:bak|tmp)$|\.corrupt-\d+$/.test(name);
}

/** writes a crash cut short leave behind (`<name>.<pid>.<n>.tmp`) are removed once they are this old */
const STALE_TMP_MS = 60_000;

/** Removes the temporary files of writes a crash cut short, in `dir` (not its subfolders). */
export function sweepStaleTmp(dir: string, now = Date.now()): void {
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const n of names) {
    if (!/\.\d+\.\d+\.tmp$/.test(n)) continue;
    const f = join(dir, n);
    try { if (now - statSync(f).mtimeMs > STALE_TMP_MS) rmSync(f, { force: true }); } catch { /* gone already */ }
  }
}

/**
 * A JSON file's value; undefined when there is none. A file that is torn or corrupt (a crash or power cut while an
 * older version wrote it, a disk error) is moved aside as `<path>.corrupt-<time>` and its `.bak`, the version before,
 * is read instead. Throws only when there is no good copy.
 */
export function readJson<T>(path: string, log: Logger = silentLogger): T | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch (e) {
    let older: T;
    try { older = JSON.parse(readFileSync(`${path}.bak`, 'utf8')) as T; } catch { throw e; }
    // moved aside, so the next write doesn't keep it as the backup
    try { renameSync(path, `${path}.corrupt-${Date.now()}`); } catch { /* left where it is */ }
    log.warn(`store: ${path} was unreadable; read its backup instead`, String(e));
    return older;
  }
}

/** a write that failed (a full disk, a folder gone) is tried again this much later, until it lands */
const WRITE_RETRY_MS = 5_000;

export class JsonFile<T> {
  private value: T;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failing = false;
  constructor(
    public readonly path: string, defaults: () => T, private debounceMs = 150, private log: Logger = silentLogger,
    normalize?: (raw: unknown) => T, private mode?: number,
  ) {
    let v: T | undefined;
    try {
      const raw = readJson<unknown>(path, log);
      if (raw !== undefined) v = normalize ? normalize(raw) : (raw as T);
    } catch (e) {
      log.warn(`store: could not read ${path}; starting fresh`, String(e));
      try { renameSync(path, `${path}.corrupt-${Date.now()}`); } catch { /* ignore */ }
    }
    this.value = v ?? defaults();
  }
  get(): T { return this.value; }
  set(v: T): void { this.value = v; this.schedule(); }
  update(fn: (v: T) => T | void): T {
    const r = fn(this.value);
    if (r !== undefined) this.value = r as T;
    this.schedule();
    return this.value;
  }
  private schedule(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.writeNow(); }, this.debounceMs);
  }
  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; this.writeNow(); }
  }
  private writeNow(): void {
    try {
      writeFileAtomic(this.path, JSON.stringify(this.value, null, 2), this.mode, true);
      if (this.failing) this.log.info(`store: ${this.path} written again`);
      this.failing = false;
    } catch (e) {
      // logged once per run of failures; the value stays in memory and is written once it can be
      if (!this.failing) this.log.error(`store: write failed ${this.path}; trying again every ${WRITE_RETRY_MS / 1000} s`, String(e));
      this.failing = true;
      if (!this.timer) {
        this.timer = setTimeout(() => { this.timer = null; this.writeNow(); }, WRITE_RETRY_MS);
        this.timer.unref?.();
      }
    }
  }
}

/** a phone's registration for notifications (`devices.setPush`): its FCM token stays here, never on the wire */
export interface StoredPush extends PushRegistration { at: number }
/**
 * `memberId`/`memberEmail`: on a team's AppuBot Cloud computer, the team member (the backend's account id and email)
 * this device was paired for, so removing them revokes every device of theirs. Never sent
 * on the wire.
 */
/** `identity`: the id the device pairs with (`DeviceIdentity.id`, the phone's own), so pairing again takes its old place */
export interface StoredDevice extends Device { tokenHash: string; push?: StoredPush; memberId?: string; memberEmail?: string; identity?: string }
/** `removedMembers`: team members removed from this computer (their devices revoked; a new pairing for them clears it) */
/** `sharingSettled`: a team's computer settled its bots from before personal and shared (`BotsService.settleSharing`) */
export interface DevicesFile { devices: StoredDevice[]; revoked: string[]; removedMembers?: string[]; sharingSettled?: boolean }
/**
 * What was last pushed to the Telegram bot's own profile (`tgId`: which Telegram bot; a new token starts over):
 * its name, its description and a key of the avatar its photo was drawn from.
 */
export interface TelegramProfileSync { tgId: number; name?: string; about?: string; photo?: string }
export interface StoredChannel extends Channel { token?: string; profile?: TelegramProfileSync; pending?: (ChannelRequest & { chatId?: string })[] }
/**
 * A bot's Slack or Discord account (messengers.json, owner-only): its tokens by name, and where each waiting person wrote
 * from. `cards`: iMessage, the contact card each person last got (their handle → the card's key, `contactCard.ts`).
 */
export interface StoredMessenger extends Omit<Messenger, 'signedIn' | 'pending'> { tokens?: Record<string, string>; pending: (ChannelRequest & { conv?: string })[]; cards?: Record<string, string> }
/** The Composio sign-in: the OAuth client it was made with and its tokens (owner-only file; never sent anywhere). */
export interface StoredComposioAuth { clientId: string; accessToken: string; refreshToken?: string; expiresAt: number; account?: string }
/**
 * apps.json: the OAuth client AppuBot registered with Composio (per redirect URI: the gateway's port), the sign-in,
 * the apps with an ACTIVE connection as last seen (what the bots follow), the apps listed each refresh, and when the
 * whole directory was last looked through for connections made elsewhere.
 */
export interface StoredApps {
  client?: { clientId: string; redirectUri: string };
  /** the clients registered for devices signing in themselves, by their return address */
  deviceClients?: Record<string, string>;
  auth?: StoredComposioAuth;
  connected?: string[];
  watched?: string[];
  sweptAt?: number;
  /** of an app with several accounts, the one the bots' calls use when they name none: toolkit slug → account id */
  defaults?: Record<string, string>;
  /** apps Composio refused to connect here (no sign-in of its own, not offered, retired): off the Apps page from then on */
  unavailable?: Record<string, 'needs-setup' | 'not-offered' | 'retired'>;
  /** apps connected on their own servers (`directApps.ts`), by slug */
  direct?: Record<string, StoredDirectApp>;
}

/** One app on its own server: added (it needs no sign-in) or signed in with the person's own account. */
export interface StoredDirectApp {
  addedAt: number;
  /** AppuBot as that server's sign-in knows it, registered once per return address */
  client?: { clientId: string; clientSecret?: string; authMethod: string; redirectUri: string };
  /** where to sign in and renew, as the server said when the client was registered */
  at?: { resource: string; authorizeUrl: string; tokenUrl: string; registerUrl?: string; scopes: string[] };
  tokens?: { accessToken: string; refreshToken?: string; expiresAt?: number };
  account?: string;
  /** it needs no sign-in: added once its server answered */
  open?: boolean;
  /** the app no longer takes the sign-in: connect it again */
  expired?: boolean;
}
/**
 * `hidden`: a document's preview page, shown with its file and left out of the Files list. `person`: who made a file of
 * no chat (an upload, a download), as `Bot.memberId` names them, on a computer several people use
 */
export interface FileRecord extends FileAttachment { storedPath: string; threadId?: string; createdAt: number; hidden?: boolean; person?: string }

/** An archived chunk of a thread's older messages: `<n>.json` in its archive folder, with their time range. */
export interface ArchiveRef { n: number; count: number; first: number; last: number }
interface ThreadFile { thread: Thread; messages: Message[]; archive?: ArchiveRef[] }

export interface ThreadStoreOptions {
  debounceMs?: number;
  /**
   * How long a save may wait while a reply streams in (`scheduleSave(id, { streaming: true })`). Each save writes the
   * whole thread file on the main process, so streamed text is saved every few seconds rather than on every short
   * debounce; the turn's end writes it at once (`flushThread`). Never shorter than `debounceMs`. Default 2000.
   */
  streamingSaveMs?: number;
  /** messages a thread file keeps before the oldest go to the archive */
  hotMax?: number;
  /** ... how many stay when they do */
  hotKeep?: number;
  /** a thread file bigger than this (JSON characters) archives its older half */
  hotMaxBytes?: number;
  /** archived chunks kept in memory */
  chunkCache?: number;
}

/**
 * A thread's modes cut to the ones AppuBot offers for its agent (lists saved before a change keep the old ones), and
 * its mode moved onto one of them (Auto for an older Ask permissions).
 */
function withOfferedModes(t: Thread): Thread {
  const modes = providerModes(t.providerId, t.modes);
  const modeId = toOfferedMode(t.providerId, t.modeId);
  const out = modeId === t.modeId && modes.length === t.modes.length && modes.every((m, i) => m === t.modes[i]) ? t : { ...t, modes, modeId };
  return creditTidyThread(out);
}

/**
 * AppuBot AI (the launch bonus) runs Sonnet and Haiku at the standard speed only: a thread or bot saved before that
 * keeps none of the other models in its lists or pick, and no fast mode (the session would refuse them anyway).
 */
function creditTidyThread(t: Thread): Thread {
  if (t.providerId !== APPUBOT_AI_PROVIDER_ID) return t;
  const models = t.models.filter((m) => creditModelAllowed(m.id));
  const keepModel = !t.modelId || creditModelAllowed(t.modelId);
  if (models.length === t.models.length && keepModel && !t.fast && !t.fastAvailable) return t;
  const next: Thread = { ...t, models, fast: false, fastAvailable: false };
  if (!keepModel) delete next.modelId;
  return next;
}
function creditTidyBot(b: Bot): Bot {
  if (b.providerId !== APPUBOT_AI_PROVIDER_ID || (!b.fast && (!b.modelId || creditModelAllowed(b.modelId)))) return b;
  const next: Bot = { ...b, fast: false };
  if (next.modelId && !creditModelAllowed(next.modelId)) delete next.modelId;
  return next;
}

export class ThreadStore {
  private index: JsonFile<Thread[]>;
  private byId = new Map<string, Thread>();
  /** each thread's recent messages (the rest are archived) */
  private messages = new Map<string, Message[]>();
  private refs = new Map<string, ArchiveRef[]>();
  /** loaded archive chunks by `<threadId>#<n>`, least recently used first */
  private chunks = new Map<string, Message[]>();
  /** each thread's pending save, and when it is due */
  private timers = new Map<string, { timer: ReturnType<typeof setTimeout>; at: number }>();
  private dir: string;
  private debounceMs: number;
  private streamingSaveMs: number;
  private readonly openedAt = Date.now();
  private o: Required<Omit<ThreadStoreOptions, 'debounceMs' | 'streamingSaveMs'>>;

  constructor(dataDir: string, private log: Logger = silentLogger, opts: ThreadStoreOptions = {}) {
    this.debounceMs = opts.debounceMs ?? 500;
    this.streamingSaveMs = Math.max(this.debounceMs, opts.streamingSaveMs ?? 2000);
    this.o = { hotMax: opts.hotMax ?? 600, hotKeep: opts.hotKeep ?? 200, hotMaxBytes: opts.hotMaxBytes ?? 8_000_000, chunkCache: opts.chunkCache ?? 24 };
    this.dir = join(dataDir, 'threads');
    mkdirSync(this.dir, { recursive: true });
    sweepStaleTmp(this.dir);
    const indexPath = join(dataDir, 'threads.json');
    const hadIndex = existsSync(indexPath);
    this.index = new JsonFile<Thread[]>(indexPath, () => [], 150, log);
    for (const t of this.index.get()) {
      const p = ThreadSchema.safeParse(t);
      if (p.success) this.byId.set(p.data.id, withOfferedModes({ ...p.data, lastMessagePreview: stripCitations(p.data.lastMessagePreview) }));
    }
    if (!hadIndex) this.rebuildIndex();
    // a line an earlier version saved that says nothing to a person (shownPreview): the last message that does
    for (const t of this.byId.values()) if (t.lastMessagePreview && !shownPreview(t.lastMessagePreview)) t.lastMessagePreview = chatPreview(this.getMessages(t.id));
  }

  private rebuildIndex(): void {
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue;
      try {
        const tf = readJson<ThreadFile>(join(this.dir, f));
        const p = ThreadSchema.safeParse(tf?.thread);
        if (p.success) this.byId.set(p.data.id, withOfferedModes(p.data));
      } catch { /* ignore */ }
    }
    this.persistIndex();
  }

  private persistIndex(): void { this.index.set([...this.byId.values()]); }

  list(): Thread[] { return [...this.byId.values()]; }
  get(id: string): Thread | undefined { return this.byId.get(id); }

  put(thread: Thread): void {
    thread = withOfferedModes(thread);
    this.byId.set(thread.id, thread);
    if (!this.messages.has(thread.id)) this.messages.set(thread.id, this.loadMessages(thread.id));
    this.persistIndex();
    this.scheduleSave(thread.id);
  }

  getMessages(id: string): Message[] {
    let m = this.messages.get(id);
    if (!m) { m = this.loadMessages(id); this.messages.set(id, m); }
    return m;
  }

  private loadMessages(id: string): Message[] {
    try {
      const tf = readJson<ThreadFile>(join(this.dir, `${id}.json`), this.log);
      if (!tf) return [];
      const refs = Array.isArray(tf.archive) ? tf.archive.filter((r) => Number.isInteger(r?.n) && Number.isFinite(r.first) && Number.isFinite(r.last)) : [];
      if (refs.length) this.refs.set(id, refs);
      const messages = parseMessages(tf.messages);
      const kept = withoutCitations(withoutMemoryLines(messages)).map((m) => this.closed(m));
      // memory lines and citation marks older versions left, a reply cut off: the file is written without them
      if (kept.length !== messages.length || kept.some((m, i) => m !== messages[i])) this.scheduleSave(id);
      return kept;
    } catch (e) {
      this.log.warn(`store: could not read thread ${id}`, String(e));
      return [];
    }
  }

  /** A reply still being written when AppuBot last stopped (a crash, a forced quit): nothing writes it any more. */
  private closed(m: Message): Message {
    return m.status === 'streaming' && m.updatedAt < this.openedAt ? { ...m, status: 'cancelled', stopReason: 'restarted' } : m;
  }

  private archiveDir(id: string): string { return join(this.dir, `${id}.archive`); }

  /** The archived chunks of a thread, oldest first. */
  archiveRefs(id: string): ArchiveRef[] {
    this.getMessages(id);
    return this.refs.get(id) ?? [];
  }

  private loadChunk(id: string, n: number): Message[] {
    const key = `${id}#${n}`;
    let list = this.chunks.get(key);
    if (list) this.chunks.delete(key);
    else list = this.readChunk(id, n);
    this.chunks.set(key, list);
    while (this.chunks.size > this.o.chunkCache) this.chunks.delete(this.chunks.keys().next().value!);
    return list;
  }

  private readChunk(id: string, n: number): Message[] {
    try { return withoutCitations(withoutMemoryLines(parseMessages(readJson<{ messages: unknown }>(join(this.archiveDir(id), `${n}.json`))?.messages))); }
    catch (e) { this.log.warn(`store: could not read archive ${n} of thread ${id}`, String(e)); return []; }
  }

  /**
   * Every message of a thread, archived ones first, read for a one-off pass (the search index): what is in memory is
   * used, the rest read from disk without being kept, so going through every chat doesn't fill the caches.
   */
  readAllMessages(id: string): Message[] {
    const hot = this.messages.get(id) ?? this.loadMessages(id);
    const refs = this.refs.get(id) ?? [];
    return [...refs.flatMap((r) => this.chunks.get(`${id}#${r.n}`) ?? this.readChunk(id, r.n)), ...hot];
  }

  /**
   * A page of the conversation made of `threadIds` (`historyPage` semantics), reading archived chunks only when the
   * page reaches back into their time range.
   */
  page(threadIds: readonly string[], o: HistoryPageOptions): { messages: Message[]; hasMore: boolean } {
    interface Seg { first: number; last: number; load: () => Message[] }
    const segs: Seg[] = [];
    for (const id of threadIds) {
      const hot = this.getMessages(id);
      if (hot.length) {
        let first = Infinity, last = -Infinity;
        for (const m of hot) { first = Math.min(first, m.createdAt); last = Math.max(last, m.createdAt); }
        segs.push({ first, last, load: () => hot });
      }
      for (const r of this.refs.get(id) ?? []) segs.push({ first: r.first, last: r.last, load: () => this.loadChunk(id, r.n) });
    }
    const bound = o.before?.createdAt ?? Infinity;
    // newest first; a segment that starts after the cursor holds nothing before it
    const todo = segs.filter((g) => g.first <= bound).sort((a, b) => b.last - a.last);
    const got: Message[] = [];
    let i = 0;
    for (; i < todo.length; i++) {
      const next = todo[i]!;
      if (o.since === undefined || next.last < o.since) {
        const cands = got.filter((m) => !o.before || compareMessages(m, o.before) < 0).sort(compareMessages);
        // enough newer messages already: this segment and the rest only hold older ones
        if (cands.length >= o.limit && next.last < cands[cands.length - o.limit]!.createdAt) break;
      }
      got.push(...next.load());
    }
    const page = historyPage(got, o);
    return { messages: page.messages, hasMore: page.hasMore || i < todo.length };
  }

  /**
   * Mark a thread's messages dirty: saved within `debounceMs`, or within `streamingSaveMs` for text streaming in. A save
   * already due sooner stays as it is; a streaming one due later is brought forward by any other change.
   */
  scheduleSave(id: string, o: { streaming?: boolean } = {}): void {
    const wait = o.streaming ? this.streamingSaveMs : this.debounceMs;
    const at = Date.now() + wait;
    const pending = this.timers.get(id);
    if (pending && pending.at <= at) return;
    if (pending) clearTimeout(pending.timer);
    this.timers.set(id, { at, timer: setTimeout(() => { this.timers.delete(id); this.writeThread(id); }, wait) });
  }

  flushThread(id: string): void {
    const pending = this.timers.get(id);
    if (pending) clearTimeout(pending.timer);
    this.timers.delete(id);
    this.writeThread(id);
  }

  private writeThread(id: string): void {
    const thread = this.byId.get(id);
    if (!thread) return;
    try {
      const messages = this.getMessages(id);
      let json = JSON.stringify({ thread, messages, archive: this.refs.get(id) ?? [] });
      if ((messages.length > this.o.hotMax || json.length > this.o.hotMaxBytes) && this.archiveOldest(id, messages, json.length > this.o.hotMaxBytes)) {
        json = JSON.stringify({ thread, messages, archive: this.refs.get(id) ?? [] });
      }
      writeFileAtomic(join(this.dir, `${id}.json`), json, undefined, true);
    } catch (e) { this.log.error(`store: write thread ${id} failed`, String(e)); }
  }

  /**
   * Move the oldest settled messages of a long thread into a new archive chunk (written before the thread file that
   * lists it, so a crash in between leaves at most an unlisted chunk, overwritten next time). Mutates `messages`.
   */
  private archiveOldest(id: string, messages: Message[], tooBig: boolean): boolean {
    const keep = tooBig ? Math.max(20, Math.floor(messages.length / 2)) : this.o.hotKeep;
    let k = 0;
    while (k < messages.length - keep && messages[k]!.status !== 'streaming') k++;
    if (!k) return false;
    const moved = messages.slice(0, k);
    const refs = this.refs.get(id) ?? [];
    const n = (refs[refs.length - 1]?.n ?? 0) + 1;
    let first = Infinity, last = -Infinity;
    for (const m of moved) { first = Math.min(first, m.createdAt); last = Math.max(last, m.createdAt); }
    writeFileAtomic(join(this.archiveDir(id), `${n}.json`), JSON.stringify({ threadId: id, messages: moved }));
    this.refs.set(id, [...refs, { n, count: moved.length, first, last }]);
    messages.splice(0, k);
    this.chunks.set(`${id}#${n}`, moved);
    while (this.chunks.size > this.o.chunkCache) this.chunks.delete(this.chunks.keys().next().value!);
    this.log.info(`store: archived ${moved.length} older messages of thread ${id} (chunk ${n})`);
    return true;
  }

  delete(id: string): void {
    const pending = this.timers.get(id);
    if (pending) clearTimeout(pending.timer);
    this.timers.delete(id);
    this.byId.delete(id);
    this.messages.delete(id);
    this.refs.delete(id);
    for (const key of [...this.chunks.keys()]) if (key.startsWith(`${id}#`)) this.chunks.delete(key);
    this.persistIndex();
    rmSync(join(this.dir, `${id}.json`), { force: true });
    rmSync(join(this.dir, `${id}.json.bak`), { force: true });
    rmSync(this.archiveDir(id), { recursive: true, force: true });
  }

  /** How much room a thread's messages take on disk (its file and archive), for Settings › Transfer's sizes. */
  diskBytes(id: string): number {
    let total = 0;
    try { total += statSync(join(this.dir, `${id}.json`)).size; } catch { /* not written yet */ }
    try { for (const f of readdirSync(this.archiveDir(id))) { try { total += statSync(join(this.archiveDir(id), f)).size; } catch { /* gone */ } } } catch { /* no archive */ }
    return total;
  }

  /** Every message of a thread, archived ones first (a bot's bundle carries whole chats). */
  allMessages(id: string): Message[] {
    const refs = this.archiveRefs(id);
    return [...refs.flatMap((r) => this.loadChunk(id, r.n)), ...this.getMessages(id)];
  }

  /**
   * One message out of a thread, wherever it is kept: its recent messages, or an archived chunk (written again
   * without it; a chunk left empty goes). The message taken out, or undefined when the thread has none of that id.
   */
  removeMessage(id: string, messageId: string): Message | undefined {
    const hot = this.getMessages(id);
    const at = hot.findIndex((m) => m.id === messageId);
    if (at >= 0) {
      const [gone] = hot.splice(at, 1);
      this.scheduleSave(id);
      return gone;
    }
    const refs = this.refs.get(id) ?? [];
    for (const r of refs) {
      const chunk = this.loadChunk(id, r.n);
      const i = chunk.findIndex((m) => m.id === messageId);
      if (i < 0) continue;
      const [gone] = chunk.splice(i, 1);
      if (chunk.length) {
        writeFileAtomic(join(this.archiveDir(id), `${r.n}.json`), JSON.stringify({ threadId: id, messages: chunk }));
        let first = Infinity, last = -Infinity;
        for (const m of chunk) { first = Math.min(first, m.createdAt); last = Math.max(last, m.createdAt); }
        this.refs.set(id, refs.map((x) => (x.n === r.n ? { ...x, count: chunk.length, first, last } : x)));
      } else {
        this.refs.set(id, refs.filter((x) => x.n !== r.n));
        this.chunks.delete(`${id}#${r.n}`);
        rmSync(join(this.archiveDir(id), `${r.n}.json`), { force: true });
      }
      this.scheduleSave(id);
      return gone;
    }
    return undefined;
  }

  /** A thread's messages set whole (a bot imported with its chats): all hot, archived as it grows. */
  setMessages(id: string, messages: Message[]): void {
    this.messages.set(id, messages);
    this.refs.delete(id);
    this.scheduleSave(id);
  }

  /** Drop cached messages for threads not touched recently (keeps memory bounded). */
  evict(keep: Set<string>): void {
    for (const id of [...this.messages.keys()]) if (!keep.has(id) && !this.timers.has(id)) this.messages.delete(id);
  }

  flush(): void {
    for (const id of [...this.timers.keys()]) this.flushThread(id);
    this.index.flush();
  }

  /** The index of threads on disk now (a thread's own file: `flushThread`). */
  flushIndex(): void { this.index.flush(); }
}

/** The messages without the memory lines older versions put in chats (chat-core `isMemoryNoticePart`); one left empty goes. */
function withoutMemoryLines(messages: Message[]): Message[] {
  return messages.flatMap((m) => {
    if (!m.parts.some(isMemoryNoticePart)) return [m];
    const parts = m.parts.filter((p) => !isMemoryNoticePart(p));
    return parts.length ? [{ ...m, parts }] : [];
  });
}

/** A bot's words without the citation marks older versions kept (protocol `stripCitations`); the user's stay as typed. */
function withoutCitations(messages: Message[]): Message[] {
  return messages.map((m) => {
    if (m.role !== 'agent') return m;
    let changed = false;
    const parts = m.parts.map((p) => {
      if (p.type !== 'text' && p.type !== 'thought') return p;
      const text = stripCitations(p.text);
      if (text === p.text) return p;
      changed = true;
      return { ...p, text };
    });
    return changed ? { ...m, parts } : m;
  });
}

function parseMessages(raw: unknown): Message[] {
  return (Array.isArray(raw) ? raw : []).flatMap((m) => {
    if (m && typeof m === 'object' && isOldThreadLine(m)) return [];
    const p = MessageSchema.safeParse(m);
    return p.success ? [p.data] : [];
  });
}

/** A routine's run as kept: its reply's id tells how it went; `skipped` while the computer was paused. */
export interface StoredRoutineRun { routineId: string; botId: string; at: number; threadId?: string; messageId?: string; skipped?: boolean; manual?: boolean }

/** The app's last run: no `stoppedAt` while it goes on, or where nothing ended it (a power cut); `bySystem`: it ended with the computer. */
export interface AppRun { startedAt: number; stoppedAt?: number; bySystem?: boolean }

/** The Library's folders in order, which folder each file is in (by its item's key), and how many changes there were. */
export interface LibraryFoldersFile { rev: number; folders: LibraryFolder[]; placed: Record<string, string> }

export class Store {
  settings: JsonFile<Settings>;
  bots: JsonFile<Bot[]>;
  devices: JsonFile<DevicesFile>;
  routines: JsonFile<Routine[]>;
  /** each routine run's start, chat and reply (the newest `ROUTINE_RUNS_KEPT`) */
  routineRuns: JsonFile<StoredRoutineRun[]>;
  /** null before the first run that kept one */
  appRun: JsonFile<AppRun | null>;
  groups: JsonFile<Group[]>;
  providers: JsonFile<ProviderSpec[]>;
  channels: JsonFile<StoredChannel[]>;
  messengers: JsonFile<StoredMessenger[]>;
  apps: JsonFile<StoredApps>;
  files: JsonFile<FileRecord[]>;
  libraryFolders: JsonFile<LibraryFoldersFile>;
  threads: ThreadStore;

  /** `systemDir`: where the computer's own state goes (AppuBot Cloud: `CorePaths.systemDir`); default `dataDir` */
  constructor(public readonly dataDir: string, log: Logger = silentLogger, systemDir = dataDir) {
    mkdirSync(dataDir, { recursive: true });
    sweepStaleTmp(dataDir);
    const f = (n: string) => join(dataDir, n);
    this.settings = new JsonFile<Settings>(f('settings.json'), () => SettingsSchema.parse({}), 150, log, (raw) => {
      // a speech model or voice this version doesn't know (saved by a newer one) is the default, not a reset of everything
      const r = raw as { voice?: unknown } | null;
      const p = SettingsSchema.safeParse(r && typeof r === 'object' && r.voice ? { ...r, voice: tidyVoiceSettings(r.voice) } : raw);
      // the chat shows answers only for now (the switch is hidden in both apps): a saved "everything" goes back
      // a default level the agent doesn't offer becomes its own of the same level; none is Ask
      return p.success
        ? {
          ...p.data, chatView: 'answers', defaultModeId: toOfferedMode(p.data.defaultProviderId, p.data.defaultModeId) || LEVEL_MODE_ID.ask,
          // AppuBot AI (the launch bonus) as the default agent: Sonnet or Haiku only
          ...(p.data.defaultProviderId === APPUBOT_AI_PROVIDER_ID && p.data.defaultModelId && !creditModelAllowed(p.data.defaultModelId) ? { defaultModelId: '' } : {}),
        }
        : SettingsSchema.parse({});
    });
    // bots saved by older versions get the fields added since (each as its default)
    this.bots = new JsonFile<Bot[]>(f('bots.json'), () => [], 150, log, (raw) => (Array.isArray(raw) ? raw : []).map((b: unknown) => {
      const p = BotSchema.safeParse(b);
      // a bot on a mode its agent doesn't offer moves to that agent's own of the same level
      if (!p.success) return b as Bot;
      const bot = creditTidyBot({ ...p.data, modeId: toOfferedMode(p.data.providerId, p.data.modeId) });
      // a bot from before Settings › Global follows each value that is Settings' already (so it works as it did)
      return bot.follows ? bot : { ...bot, follows: followsOf(bot, this.settings.get()) };
    }));
    // owner-only: token hashes and phones' push tokens
    this.devices = new JsonFile<DevicesFile>(join(systemDir, 'devices.json'), () => ({ devices: [], revoked: [] }), 150, log, undefined, 0o600);
    this.routines = new JsonFile<Routine[]>(f('routines.json'), () => [], 150, log);
    this.routineRuns = new JsonFile<StoredRoutineRun[]>(f('routine-runs.json'), () => [], 500, log, (raw) => (Array.isArray(raw) ? raw : []));
    this.appRun = new JsonFile<AppRun | null>(f('app-run.json'), () => null, 150, log);
    // groups of bots; nobody is working on a room when the app starts
    this.groups = new JsonFile<Group[]>(f('groups.json'), () => [], 150, log, (raw) => (Array.isArray(raw) ? raw : []).flatMap((g: unknown) => {
      const p = GroupSchema.safeParse(g);
      return p.success ? [{ ...p.data, working: [] }] : [];
    }));
    this.providers = new JsonFile<ProviderSpec[]>(f('providers.json'), () => [], 150, log);
    this.channels = new JsonFile<StoredChannel[]>(f('channels.json'), () => [], 150, log);
    this.messengers = new JsonFile<StoredMessenger[]>(f('messengers.json'), () => [], 150, log, undefined, 0o600);
    this.apps = new JsonFile<StoredApps>(f('apps.json'), () => ({}), 150, log, undefined, 0o600);
    this.files = new JsonFile<FileRecord[]>(f('files.json'), () => [], 150, log);
    this.libraryFolders = new JsonFile<LibraryFoldersFile>(f('library-folders.json'), () => ({ rev: 0, folders: [], placed: {} }), 150, log, (raw) => {
      const r = raw as Partial<LibraryFoldersFile> | null;
      const folders = (Array.isArray(r?.folders) ? r.folders : []).flatMap((f) => { const p = LibraryFolderSchema.safeParse(f); return p.success ? [p.data] : []; });
      return { rev: typeof r?.rev === 'number' ? r.rev : 0, folders, placed: r?.placed && typeof r.placed === 'object' ? r.placed : {} };
    });
    this.threads = new ThreadStore(dataDir, log);
    // new bots start on Ask: once, on a computer from before (`moveToAsk`)
    if (!this.settings.get().askDefault) {
      const on = (l: unknown): { botId?: string; enabled?: boolean }[] => (Array.isArray(l) ? l : []).filter((x) => x?.enabled && x.botId);
      const hears = new Set([...on(this.routines.get()), ...on(this.channels.get()), ...on(this.messengers.get())].map((x) => x.botId));
      const moved = moveToAsk(this.settings.get(), this.bots.get(), (id) => hears.has(id));
      this.bots.update(() => moved.bots);
      this.settings.update(() => moved.settings);
    }
  }

  flush(): void {
    for (const j of [this.settings, this.bots, this.devices, this.routines, this.routineRuns, this.appRun, this.groups, this.providers, this.channels, this.apps, this.files, this.libraryFolders]) (j as JsonFile<unknown>).flush();
    this.threads.flush();
  }
}
