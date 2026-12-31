/**
 * The account's cloud brain on this Mac (protocol `brain.ts`, `brainGateway.ts`): while the account's overview says
 * the brain is on (`CloudAccountView.brain`), this core holds the brain's socket (`BrainClient`), keeps what it heard
 * (bots, chats, tasks, each chat's entries and the newest seq) and hands the window `brain.*`. Nothing here runs, and
 * nothing is asked of the backend, while the switch is off.
 *
 * - Resume: the newest seq is kept with the chats in `<dataDir>/cloud-brain.json` (sealed with the OS keychain where
 *   there is one, 0600, bound to the account), so a launch or a dropped socket replays exactly what was missed.
 * - Notifications: a task that ended, a task that needs the person, or a reply heard while the window is hidden is
 *   raised as an OS notification with the bot's name only (as a cloud computer's are); a click opens the chat.
 * - The window reads the brain's status (plan, caps, usage) through `brain.view`; it is read again at most every
 *   STATUS_FRESH_MS, and after a turn or task ends.
 * - Where the brain answers the computer's own protocol (`CloudAccountView.brainWire`), the window talks to it with the
 *   gateway client it uses for a computer, and this follows only the account's side of it: the status, the plans and
 *   the plan's notices. No socket, no chats kept here.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { WebSocket } from 'ws';
import {
  BRAIN_TASK_ENDED, type Bot, type BrainChat, type BrainEntry, type BrainNotice, type BrainPush, type BrainStatus, type BrainTask, type BrainTurnState,
  type BrainView, type BrainFiles, type EventName, type EventPayload, type PlanId, type PlanSignIn, type PlanSignInStarted, type PlansView, type PushKind,
} from '@appubot/protocol';
import { BrainApiError, BrainClient, PlansApiError, PlansClient, type BrainConnectionState, type WebSocketLike } from '@appubot/client';
import { cloudNoticeTitle } from '@appubot/chat-core';
import { writeFileAtomic } from '../store';
import { RpcError, errMsg } from '../util';
import { sameOwner, type CacheOwner } from './cloudCache';
import { safeName, uniquePath } from './files';
import type { NotifyOptions } from './notifications';

const VERSION = 1;
/** the window's status is read again after this long (a turn or a task ending reads it sooner) */
export const STATUS_FRESH_MS = 60_000;
/** a status read after a turn ends waits this long, so a run of turns is one read */
const STATUS_SOON_MS = 3_000;
/** the first read failed (no network yet): asked again after this long */
const STATUS_AGAIN_MS = 20_000;
/** entries kept per chat on disk (the window reads older ones from the brain) */
const KEEP_PER_CHAT = 400;
/** pages of a chat read from the brain the first time it opens (500 entries each) */
const FIRST_PAGES = 4;
const SAVE_AFTER_MS = 1_500;

export interface CloudBrainDeps {
  baseUrl: string;
  /** the session token, null signed out */
  token(): string | null;
  /** the signed-in account: the file kept for another one is dropped */
  owner(): CacheOwner | null;
  dataDir: string;
  emit<E extends EventName>(event: E, payload: EventPayload<E>): void;
  notify(o: NotifyOptions): void;
  /** the window is hidden (or the app isn't in front): notifications go to the OS */
  hidden(): boolean;
  downloadsDir?: () => string;
  secretBox?: { encrypt(plain: string): string; decrypt(sealed: string): string };
  fetch?: typeof fetch;
  openSocket?: (url: string) => WebSocketLike;
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; debug(...a: unknown[]): void };
}

interface Kept { lastSeq: number; bots: Bot[]; chats: BrainChat[]; tasks: BrainTask[]; entries: Record<string, BrainEntry[]> }
interface KeptFile { v: number; owner: CacheOwner; savedAt: number; sealed: boolean; data: string }

const empty = (): Kept => ({ lastSeq: 0, bots: [], chats: [], tasks: [], entries: {} });

export class CloudBrain {
  private client: BrainClient | null = null;
  /** the person's own AI plans for the cloud computers, asked only while the brain is followed or a plan someone shares with them has one */
  private plansClient: PlansClient | null = null;
  private shared = false;
  private offs: (() => void)[] = [];
  private kept: Kept = empty();
  private turns: Record<string, { turnId: string; state: BrainTurnState }> = {};
  private link: BrainConnectionState = 'idle';
  private error: string | undefined;
  private status: BrainStatus | null = null;
  private statusAt = 0;
  private statusReading: Promise<void> | null = null;
  private statusTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private read = new Set<string>();
  private lastSent = '';
  /** notices raised here, so one heard on the socket and the push is raised once */
  private raised = new Set<string>();
  /** following only the account's side: the window holds the brain's own gateway (`CloudAccountView.brainWire`) */
  private wire = false;

  constructor(private deps: CloudBrainDeps) {}

  get on(): boolean { return this.client !== null; }
  private get file(): string { return join(this.deps.dataDir, 'cloud-brain.json'); }

  /**
   * The account's switch as last read (and whether anyone is signed in): starts or stops following the brain. `wire`:
   * the window reaches the brain over its gateway, so only its status and plans are followed here. `shared`: a plan
   * someone shares with them has a brain, where their own AI plans run their bots.
   */
  follow(on: boolean, wire = false, shared = false): void {
    this.shared = shared;
    const owner = this.deps.owner();
    if (on && owner) {
      if (this.client && this.wire === wire) return;
      // a change of way: what was kept for the other goes (the gateway's chats are the brain's own)
      if (this.client) this.stop(true);
      this.start(wire);
      return;
    }
    if (this.client || existsSync(this.file)) this.stop(true);
  }

  /** The account's plan as last read: once it changes, what the brain allows is another thing (its caps, a free week that ended). */
  planIs(plan: string): void {
    const before = this.plan;
    this.plan = plan;
    if (before !== undefined && before !== plan) void this.readStatus(true);
  }

  /** following only the account's side of the brain (its gateway is the window's) */
  get wired(): boolean { return this.on && this.wire; }

  private start(wire: boolean): void {
    this.wire = wire;
    this.kept = wire ? empty() : this.load() ?? empty();
    this.error = undefined;
    const client = new BrainClient({
      baseUrl: this.deps.baseUrl, token: () => this.deps.token(), lastSeq: this.kept.lastSeq,
      ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}),
      openSocket: this.deps.openSocket ?? ((url) => new WebSocket(url, { handshakeTimeout: 15_000 }) as unknown as WebSocketLike),
    });
    this.client = client;
    if (wire) {
      // its REST alone (the status); the socket is the window's gateway
      this.deps.log.info('cloud brain: following the account (the window holds its gateway)');
      this.changed(false);
      void this.readStatus(true);
      return;
    }
    this.offs = [
      client.on('ready', (r) => {
        this.kept = { ...this.kept, bots: r.bots, chats: r.chats, tasks: r.tasks };
        this.turns = {};
        this.changed();
        void this.readStatus(true);
      }),
      client.on('bot', ({ bot, removed }) => {
        const bots = this.kept.bots.filter((b) => b.id !== bot.id);
        this.kept.bots = removed ? bots : [...bots, bot];
        this.changed();
      }),
      client.on('chat', (c) => { this.kept.chats = upsert(this.kept.chats, c); this.changed(); }),
      client.on('task', (t) => {
        this.kept.tasks = upsert(this.kept.tasks, t);
        this.changed();
        if (BRAIN_TASK_ENDED.includes(t.state)) this.statusSoon();
      }),
      client.on('turn', (f) => {
        if (f.state === 'queued' || f.state === 'running') this.turns[f.chatId] = { turnId: f.turnId, state: f.state };
        else if (this.turns[f.chatId]?.turnId === f.turnId) { delete this.turns[f.chatId]; this.statusSoon(); }
        this.changed(false);
      }),
      client.on('entry', (e) => {
        const list = this.kept.entries[e.chatId] ?? [];
        if (!list.some((x) => x.seq === e.seq)) this.kept.entries[e.chatId] = [...list, e].slice(-KEEP_PER_CHAT * 2);
        this.kept.lastSeq = Math.max(this.kept.lastSeq, e.seq);
        this.deps.emit('brain.entry', e);
        this.saveSoon();
      }),
      client.on('live', (f) => this.deps.emit('brain.live', f)),
      client.on('notice', (n) => this.notice(n)),
      client.on('resync', (seq) => {
        this.kept = { ...this.kept, lastSeq: seq, entries: {} };
        this.read.clear();
        this.deps.emit('brain.resync', {});
        this.saveSoon();
      }),
      client.on('state', (s) => { this.link = s; if (s === 'open') this.error = undefined; this.changed(false); }),
      client.on('error', (e) => {
        if (e.clientId) return;
        this.error = e.code;
        this.changed(false);
        this.deps.log.info('cloud brain:', e.code, e.message);
      }),
    ];
    this.deps.log.info('cloud brain: following the account’s brain');
    client.start();
    this.changed(false);
  }

  /** Stops following; `forget`: what was kept goes too (the switch off, signed out). */
  stop(forget = false): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.client?.stop();
    this.client = null;
    if (this.statusTimer) clearTimeout(this.statusTimer);
    this.statusTimer = null;
    if (this.saveTimer) { clearTimeout(this.saveTimer); this.saveTimer = null; if (!forget) this.save(); }
    this.turns = {};
    this.status = null;
    this.statusAt = 0;
    // one still on its way is the old way's answer
    this.statusReading = null;
    this.wire = false;
    this.link = 'idle';
    this.error = undefined;
    this.read.clear();
    this.kept = empty();
    if (forget) { try { rmSync(this.file, { force: true }); } catch { /* gone */ } }
    this.changed(false);
  }

  shutdown(): void { this.stop(false); }

  /* ------------------------------------------------------------ the window */

  snapshot(): BrainView {
    return {
      on: this.on, link: this.link, ...(this.error ? { error: this.error } : {}),
      status: this.status, ...(this.statusAt ? { statusAt: this.statusAt } : {}),
      bots: this.kept.bots, chats: this.kept.chats, tasks: this.kept.tasks, turns: { ...this.turns },
    };
  }

  async view(refresh = false): Promise<BrainView> {
    if (this.on) await this.readStatus(refresh);
    return this.snapshot();
  }

  async entries(chatId: string): Promise<BrainEntry[]> {
    const c = this.need();
    if (!this.read.has(chatId)) {
      let after = 0;
      let got: BrainEntry[] = [];
      for (let page = 0; page < FIRST_PAGES; page++) {
        const r = await c.entries(after, { chatId, limit: 500 }).catch((e: unknown) => { throw toRpc(e); });
        got = got.concat(r.entries);
        if (!r.more || !r.entries.length) break;
        after = r.entries.at(-1)!.seq;
      }
      const bySeq = new Map([...(this.kept.entries[chatId] ?? []), ...got].map((e) => [e.seq, e]));
      this.kept.entries[chatId] = [...bySeq.values()].sort((a, b) => a.seq - b.seq);
      this.read.add(chatId);
      this.saveSoon();
    }
    return this.kept.entries[chatId] ?? [];
  }

  send(p: { text: string; chatId?: string; botId?: string; clientId: string }): Promise<{ chatId: string; turnId: string }> {
    return this.need().send(p.text, { ...(p.chatId ? { chatId: p.chatId } : { botId: p.botId! }), clientId: p.clientId }).catch((e: unknown) => { throw toRpc(e); });
  }

  cancel(turnId: string): { ok: true } {
    if (!this.need().cancelTurn(turnId)) throw new RpcError('unavailable', 'Not connected to the cloud.');
    return { ok: true };
  }

  task(p: { taskId: string; action: 'cancel' | 'message'; text?: string }): { ok: true } {
    const c = this.need();
    const sent = p.action === 'cancel' ? c.cancelTask(p.taskId) : c.messageTask(p.taskId, p.text ?? '');
    if (!sent) throw new RpcError('unavailable', 'Not connected to the cloud.');
    return { ok: true };
  }

  async rename(chatId: string, title: string): Promise<BrainChat> {
    const chat = await this.need().renameChat(chatId, title).catch((e: unknown) => { throw toRpc(e); });
    this.kept.chats = upsert(this.kept.chats, chat);
    this.changed();
    return chat;
  }

  async remove(chatId: string): Promise<{ ok: true }> {
    await this.need().deleteChat(chatId).catch((e: unknown) => { throw toRpc(e); });
    this.kept.chats = this.kept.chats.filter((c) => c.id !== chatId);
    delete this.kept.entries[chatId];
    this.read.delete(chatId);
    this.changed();
    return { ok: true };
  }

  files(path: string): Promise<BrainFiles> {
    return this.need().files(path).catch((e: unknown) => { throw toRpc(e); });
  }

  /** a file of the saved home, into Downloads under a free name */
  async download(path: string): Promise<{ path: string }> {
    const r = await this.need().readFile(path).catch((e: unknown) => { throw toRpc(e); });
    const dir = this.deps.downloadsDir?.() ?? join(homedir(), 'Downloads');
    mkdirSync(dir, { recursive: true });
    const to = uniquePath(dir, safeName(basename(path)) || 'file');
    writeFileSync(to, new Uint8Array(r.bytes));
    return { path: to };
  }

  /* the person's own AI plans (`planSignIn.ts`) */

  plans(): Promise<PlansView> { return this.needPlans().list().catch((e: unknown) => { throw toRpc(e); }); }
  planSignIn(plan: PlanId): Promise<PlanSignInStarted> { return this.needPlans().signIn(plan).catch((e: unknown) => { throw toRpc(e); }); }
  planSignInGet(id: string): Promise<PlanSignIn> { return this.needPlans().signInGet(id).catch((e: unknown) => { throw toRpc(e); }); }
  planSignInCode(id: string, code: string): Promise<PlanSignIn> { return this.needPlans().signInCode(id, code).catch((e: unknown) => { throw toRpc(e); }); }
  planSignInCancel(id: string): Promise<PlanSignIn> { return this.needPlans().signInCancel(id).catch((e: unknown) => { throw toRpc(e); }); }
  planDisconnect(plan: PlanId): Promise<{ ok: true }> { return this.needPlans().disconnect(plan).catch((e: unknown) => { throw toRpc(e); }); }

  /** a brain push heard on the account's push socket (no brain socket was open then) */
  pushed(p: BrainPush): void {
    if (this.on) this.notice(p.notice);
  }

  /* ------------------------------------------------------------ inside */

  private need(): BrainClient {
    if (this.wire) throw new RpcError('unavailable', 'The cloud’s chats are on its own gateway.');
    if (!this.client) throw new RpcError('unavailable', 'The cloud isn’t on for this account.');
    return this.client;
  }

  private needPlans(): PlansClient {
    if (!this.client && !this.shared) throw new RpcError('unavailable', 'The cloud isn’t on for this account.');
    this.plansClient ??= new PlansClient({ baseUrl: this.deps.baseUrl, token: () => this.deps.token(), ...(this.deps.fetch ? { fetch: this.deps.fetch } : {}) });
    return this.plansClient;
  }

  private changed(save = true): void {
    const v = this.snapshot();
    const json = JSON.stringify(v);
    if (json !== this.lastSent) { this.lastSent = json; this.deps.emit('brain.updated', v); }
    if (save && this.on) this.saveSoon();
  }

  private plan: string | undefined;

  private statusSoon(ms = STATUS_SOON_MS): void {
    if (this.statusTimer) return;
    this.statusTimer = setTimeout(() => { this.statusTimer = null; void this.readStatus(true); }, ms);
    (this.statusTimer as { unref?: () => void }).unref?.();
  }

  private readStatus(force: boolean): Promise<void> {
    const c = this.client;
    if (!c) return Promise.resolve();
    if (!force && this.status && Date.now() - this.statusAt < STATUS_FRESH_MS) return Promise.resolve();
    if (this.statusReading) return this.statusReading;
    const reading: Promise<void> = c.status()
      .then((s) => { if (this.client !== c) return; this.status = s; this.statusAt = Date.now(); this.changed(false); })
      .catch((e: unknown) => {
        this.deps.log.debug('cloud brain: reading its status failed', errMsg(e));
        // where the person's bots are is known from it: asked until it has been read once
        if (this.client === c && !this.status) this.statusSoon(STATUS_AGAIN_MS);
      })
      .finally(() => { if (this.statusReading === reading) this.statusReading = null; });
    this.statusReading = reading;
    return reading;
  }

  private notice(n: BrainNotice): void {
    const key = `${n.code}:${n.at}:${n.chatId ?? ''}:${n.taskId ?? ''}`;
    if (this.raised.has(key)) return;
    this.raised.add(key);
    if (this.raised.size > 200) this.raised = new Set([...this.raised].slice(-100));
    this.deps.emit('brain.notice', n);
    if (n.code === 'free_ended' || n.code === 'free_ending' || n.code === 'limit' || n.code === 'storage') { void this.readStatus(true); return; }
    // a chat's own notices come over the window's gateway, as a computer's do
    if (this.wire) return;
    const kind = this.kindOf(n);
    if (!kind || !n.chatId || !this.deps.hidden()) return;
    const chat = this.kept.chats.find((c) => c.id === n.chatId);
    const bot = this.kept.bots.find((b) => b.id === chat?.botId);
    this.deps.notify({
      title: cloudNoticeTitle(kind, bot?.name ?? 'AppuBot'),
      level: kind === 'failed' ? 'error' : kind === 'needs-you' ? 'warning' : 'success',
      about: kind === 'needs-you' ? 'question' : kind,
      computer: 'cloud', threadId: n.chatId,
    });
  }

  private kindOf(n: BrainNotice): PushKind | null {
    if (n.code === 'needs_you') return 'needs-you';
    if (n.code === 'reply') return 'done';
    if (n.code !== 'task_ended') return null;
    const task = this.kept.tasks.find((t) => t.id === n.taskId);
    return task && (task.state === 'failed' || task.state === 'cancelled') ? 'failed' : 'done';
  }

  /* ------------------------------------------------------------ the file */

  private load(): Kept | null {
    const owner = this.deps.owner();
    if (!owner || !existsSync(this.file)) return null;
    try {
      const f = JSON.parse(readFileSync(this.file, 'utf8')) as KeptFile;
      if (f.v !== VERSION || !sameOwner(f.owner ?? {}, owner)) { rmSync(this.file, { force: true }); return null; }
      const raw = f.sealed ? this.deps.secretBox?.decrypt(f.data) ?? null : f.data;
      if (raw === null) { rmSync(this.file, { force: true }); return null; }
      const k = JSON.parse(raw) as Kept;
      return { lastSeq: Number(k.lastSeq) || 0, bots: k.bots ?? [], chats: k.chats ?? [], tasks: k.tasks ?? [], entries: k.entries ?? {} };
    } catch (e) {
      this.deps.log.warn('cloud brain: reading what was kept failed; starting over', errMsg(e));
      try { rmSync(this.file, { force: true }); } catch { /* gone */ }
      return null;
    }
  }

  private saveSoon(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => { this.saveTimer = null; this.save(); }, SAVE_AFTER_MS);
    (this.saveTimer as { unref?: () => void }).unref?.();
  }

  private save(): void {
    const owner = this.deps.owner();
    if (!owner || !this.on || this.wire) return;
    const entries = Object.fromEntries(Object.entries(this.kept.entries).map(([k, v]) => [k, v.slice(-KEEP_PER_CHAT)]));
    const raw = JSON.stringify({ ...this.kept, entries });
    let sealed: string | null = null;
    try { sealed = this.deps.secretBox?.encrypt(raw) ?? null; } catch { sealed = null; }
    const f: KeptFile = { v: VERSION, owner, savedAt: Date.now(), sealed: sealed !== null, data: sealed ?? raw };
    try { writeFileAtomic(this.file, JSON.stringify(f), 0o600); } catch (e) { this.deps.log.warn('cloud brain: saving failed', errMsg(e)); }
  }
}

function upsert<T extends { id: string }>(list: readonly T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i < 0) return [...list, item];
  const next = [...list];
  next[i] = item;
  return next;
}

/** the brain's refusal as the window's error, its code kept (`limit`, `free_ended`, `too_large`…) */
function toRpc(e: unknown): RpcError {
  if (e instanceof RpcError) return e;
  if (e instanceof BrainApiError || e instanceof PlansApiError) return new RpcError(e.code, e.message);
  return new RpcError('internal', errMsg(e));
}
