/**
 * Settings › Backups: everything on this computer (its bots' folders with their memory, skills and files; AppuBot's
 * records of bots, chats, routines, groups and settings; the Vault) in one file sealed with the person's password
 * (`backupFile.ts`), made on Back up now and on a schedule, kept in a folder (the newest `keep`), and put back.
 *
 * What stays out is what belongs to the computer and not to the person's work: the agents' keys and logins, the apps'
 * sign-in, the Slack, Discord and WhatsApp sign-ins, the bots' browsers, the MCP keys, this computer's identity and
 * pairings, its caches and downloads (the same list as an AppuBot computer's export, `cloudExport.ts`); a restore leaves
 * this computer's own in place. The Vault goes in with its secrets opened from the keychain, inside the sealed file only,
 * and is sealed with the keychain of whichever computer takes it back (`VaultService` seals secrets kept as typed on
 * its first read). The password lives in `backup.json` sealed the same way, so the schedule can run alone.
 *
 * Restoring unpacks the backup beside the data (`restore-staging/`), checked all the way through first, then restarts
 * AppuBot (`CoreDeps.relaunch`); the next start puts it in place before anything reads the data
 * (`applyPendingRestore`), moving what it replaces to `before-restore/` (one such copy, the last restore's).
 */
import { cpSync, createReadStream, createWriteStream, existsSync, linkSync, copyFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, type Stats } from 'node:fs';
import { basename, isAbsolute, join, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { BACKUP_EXT, BACKUP_KEEP_DEFAULT, newId, type BackupEvery, type BackupFile, type BackupStatus, type FileAttachment, type MethodParams } from '@appubot/protocol';
import type { CorePaths, CoreCtx } from '../context';
import { SYSTEM_FILES } from '../context';
import { JsonFile, isStoreSidecar, type FileRecord } from '../store';
import { errMsg, RpcError, type Logger } from '../util';
import { t } from '../i18n';
import { EXCLUDED_BOT_DIRS, EXCLUDED_DATA_DIRS, EXCLUDED_DATA_FILES, walk } from './cloudExport';
import { BackupFileError, END_RECORD, OpenStream, SealStream, UnpackStream, deriveKey, headBytes, newHead, readHead, recordHead } from './backupFile';

const CONFIG = 'backup.json';
const STAGING = 'restore-staging';
const BEFORE = 'before-restore';
const READY = 'ready.json';
const MANIFEST = 'manifest.json';
const DAY = 24 * 3600_000;
const EVERY_MS: Record<Exclude<BackupEvery, 'off'>, number> = { day: DAY, week: 7 * DAY };
/** a scheduled backup that failed is tried again this much later */
const RETRY_MS = 3600_000;
/** how often the schedule looks */
const TICK_MS = 10 * 60_000;
/** the first look after AppuBot starts (the computer may have slept through a day) */
const FIRST_TICK_MS = 2 * 60_000;

/** the folders of the data folder a backup leaves out, besides the export's: its own, and what a restore keeps aside */
const SKIP_DIRS: ReadonlySet<string> = new Set([...EXCLUDED_DATA_DIRS, 'backups', STAGING, BEFORE, 'cloud-files']);
/** the files left out: the export's (but the Vault, which goes in sealed), this computer's own, and the backups' settings */
const SKIP_FILES: ReadonlySet<string> = new Set([...[...EXCLUDED_DATA_FILES].filter((f) => f !== 'vault.json'), ...SYSTEM_FILES, CONFIG, 'cloud-credit.json']);
/** what Chromium keeps beside AppuBot's own files in the desktop's data folder (in use while the app runs): never touched */
const CHROMIUM_LOWER: ReadonlySet<string> = new Set(['blob_storage', 'databases', 'shared_proto_db', 'lockfile']);

/** Whether a name at the top of the data folder is AppuBot's own data that a backup carries (and a restore replaces). */
export function carriedTop(name: string, isDir: boolean): boolean {
  // Chromium's names start with a capital or hold a space ("Local Storage", "GPUCache", "Cookies"); AppuBot's never do
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(name) || CHROMIUM_LOWER.has(name)) return false;
  if (name.endsWith('.tmp') || name.endsWith(BACKUP_EXT)) return false;
  return isDir ? !SKIP_DIRS.has(name) : !SKIP_FILES.has(name) && !name.startsWith('restore-');
}

/** Whether a name at the top of the bots' folder is a bot's (the cloud computer's keeper mark stays where it is). */
const carriedBotTop = (name: string): boolean => !name.startsWith('.appubot-keep');

interface Sealed { v: string; enc?: boolean }
interface Config {
  every: BackupEvery;
  keep: number;
  folder?: string;
  password?: Sealed;
  lastAt?: number;
  lastTryAt?: number;
  lastError?: string;
}
interface Manifest { v: 1; createdAt: number; dataDir: string; botsRoot: string; filesDir: string; files: number }

export class BackupService {
  private config: JsonFile<Config>;
  private running: Promise<BackupStatus> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private first: ReturnType<typeof setTimeout> | null = null;

  constructor(private ctx: CoreCtx) {
    this.config = new JsonFile<Config>(join(ctx.paths.dataDir, CONFIG), () => ({ every: 'off', keep: BACKUP_KEEP_DEFAULT }), 150, ctx.log, undefined, 0o600);
  }

  start(): void {
    this.first = setTimeout(() => void this.tick(), FIRST_TICK_MS);
    this.first.unref?.();
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.first) clearTimeout(this.first);
    if (this.timer) clearInterval(this.timer);
    this.first = this.timer = null;
    this.config.flush();
  }

  folder(): string { return this.config.get().folder || join(this.ctx.paths.dataDir, 'backups'); }

  status(): BackupStatus {
    const c = this.config.get();
    return {
      every: c.every, keep: c.keep, folder: this.folder(), hasPassword: !!c.password, running: !!this.running,
      ...(c.lastAt ? { lastAt: c.lastAt } : {}),
      ...(c.lastError ? { lastError: c.lastError } : {}),
      ...(this.nextAt() ? { nextAt: this.nextAt() } : {}),
      canRestore: !!this.ctx.deps.relaunch,
      backups: this.list(),
    };
  }

  configure(p: MethodParams<'backup.configure'>): BackupStatus {
    if (p.folder && !isAbsolute(p.folder)) throw new RpcError('invalid_params', t('main.backup.folder'));
    this.config.update((c) => ({
      ...c,
      ...(p.every ? { every: p.every } : {}),
      ...(p.keep ? { keep: p.keep } : {}),
      ...(p.folder ? { folder: p.folder } : {}),
      ...(p.password ? { password: this.seal(p.password), lastError: undefined } : {}),
    }));
    this.config.flush();
    if (p.keep) this.prune();
    return this.changed();
  }

  /** The backups in the folder, newest first (a file that isn't one is left alone). */
  list(): BackupFile[] {
    const dir = this.folder();
    let names: string[];
    try { names = readdirSync(dir).filter((n) => n.endsWith(BACKUP_EXT)); } catch { return []; }
    const out: BackupFile[] = [];
    for (const id of names) {
      try {
        const { head } = readHead(join(dir, id));
        out.push({ id, size: statSync(join(dir, id)).size, createdAt: head.createdAt, auto: !!head.auto, ...(head.computer ? { computer: head.computer } : {}) });
      } catch { /* not ours */ }
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** Makes a backup now (one at a time: a call while one runs gets that one). */
  run(auto = false): Promise<BackupStatus> {
    if (this.running) return this.running;
    const password = this.config.get().password;
    if (!password) return Promise.reject(new RpcError('invalid_params', t('main.backup.noPassword')));
    const p = this.make(this.open(password), auto)
      .then(() => {
        this.config.update((c) => ({ ...c, lastAt: Date.now(), lastTryAt: Date.now(), lastError: undefined }));
        this.prune();
      }, (e) => {
        this.ctx.log.error('backup failed', errMsg(e));
        this.config.update((c) => ({ ...c, lastTryAt: Date.now(), lastError: errMsg(e) }));
        throw new RpcError('internal', t('main.backup.failed', { error: errMsg(e) }));
      })
      .finally(() => { this.running = null; this.config.flush(); this.changed(); })
      .then(() => this.status());
    this.running = p;
    this.changed();
    return p;
  }

  delete(id: string): BackupStatus {
    rmSync(this.pathOf(id), { force: true });
    return this.changed();
  }

  /** A backup as one of this computer's files (a link to it where the disk allows, else a copy), the previous one replaced. */
  download(id: string): FileAttachment {
    const src = this.pathOf(id);
    const { filesDir } = this.ctx.paths;
    for (const rec of this.ctx.store.files.get()) {
      if (rec.name.endsWith(BACKUP_EXT) && !rec.threadId) {
        try { rmSync(join(filesDir, rec.id), { recursive: true, force: true }); } catch { /* gone */ }
        this.ctx.store.files.update((l) => l.filter((f) => f.id !== rec.id));
      }
    }
    const fid = newId('file');
    const storedPath = join(filesDir, fid, id);
    mkdirSync(join(filesDir, fid), { recursive: true });
    try { linkSync(src, storedPath); } catch { copyFileSync(src, storedPath); }
    const rec: FileRecord = { id: fid, name: id, mimeType: 'application/octet-stream', size: statSync(storedPath).size, url: `/files/${fid}`, storedPath, createdAt: Date.now() };
    this.ctx.store.files.update((l) => [...l, rec]);
    this.ctx.store.files.flush();
    return this.ctx.s.files.toAttachment(rec);
  }

  /**
   * Checks and unpacks a backup beside the data, then restarts AppuBot to put it in place. A wrong password, another
   * kind of file or a damaged one changes nothing.
   */
  async restore(p: MethodParams<'backup.restore'>): Promise<{ restarting: boolean }> {
    const relaunch = this.ctx.deps.relaunch;
    if (!relaunch) throw new RpcError('unsupported', t('main.backup.cantRestore'));
    let src: string;
    let upload: FileRecord | undefined;
    if (p.id) src = this.pathOf(p.id);
    else if (p.fileId) {
      upload = this.ctx.store.files.get().find((f) => f.id === p.fileId);
      if (!upload) throw new RpcError('not_found', t('main.backup.notBackup'));
      src = upload.storedPath;
    } else if (p.path) src = p.path;
    else throw new RpcError('invalid_params', t('main.backup.notBackup'));
    if (this.running) await this.running.catch(() => undefined);
    const staging = join(this.ctx.paths.dataDir, STAGING);
    rmSync(staging, { recursive: true, force: true });
    try {
      const files = await unpack(src, p.password, staging);
      const manifest = JSON.parse(readFileSync(join(staging, MANIFEST), 'utf8')) as Manifest;
      if (manifest?.v !== 1) throw new BackupFileError('notBackup', 'no manifest');
      writeFileSync(join(staging, READY), JSON.stringify({ at: Date.now(), files }));
    } catch (e) {
      rmSync(staging, { recursive: true, force: true });
      throw backupError(e);
    }
    if (upload) {
      try { rmSync(join(this.ctx.paths.filesDir, upload.id), { recursive: true, force: true }); } catch { /* gone */ }
      this.ctx.store.files.update((l) => l.filter((f) => f.id !== upload!.id));
    }
    this.ctx.log.info('backup: restore unpacked; restarting to put it in place');
    setTimeout(() => relaunch(), 300);
    return { restarting: true };
  }

  /* ---------------------------------------------------------------- making */

  private async make(password: string, auto: boolean): Promise<void> {
    const { paths } = this.ctx;
    // what's in memory goes to disk first, so the backup has it
    this.ctx.store.flush();
    const createdAt = Date.now();
    const dir = this.folder();
    mkdirSync(dir, { recursive: true });
    const head = newHead({ createdAt, auto, computer: this.ctx.deps.hostName, app: this.ctx.deps.version });
    const aad = headBytes(head);
    const key = await deriveKey(password, head.kdf);
    const name = this.freeName(createdAt);
    const tmp = join(dir, `.${name}.tmp`);
    const files = this.collect();
    const manifest: Manifest = { v: 1, createdAt, dataDir: paths.dataDir, botsRoot: paths.botsRoot, filesDir: paths.filesDir, files: files.length };
    const vaultOpen = (text: string) => this.openVault(text);
    async function* records(): AsyncGenerator<Buffer> {
      const m = Buffer.from(JSON.stringify(manifest, null, 2));
      yield recordHead(MANIFEST, 0o600, m.length);
      yield m;
      for (const f of files) {
        if (basename(f.abs) === 'vault.json') {
          let text: Buffer;
          try { text = Buffer.from(vaultOpen(readFileSync(f.abs, 'utf8'))); } catch { continue; }
          yield recordHead(f.rel, 0o600, text.length);
          yield text;
          continue;
        }
        yield recordHead(f.rel, f.st.mode, f.st.size);
        // exactly the size said (a file that shrank meanwhile is padded, one that grew is cut there)
        let left = f.st.size;
        if (left > 0) {
          try {
            for await (const chunk of createReadStream(f.abs, { start: 0, end: left - 1 })) {
              const b = chunk as Buffer;
              left -= b.length;
              yield b;
            }
          } catch { /* gone or unreadable: padded below */ }
        }
        if (left > 0) yield Buffer.alloc(left);
      }
      yield END_RECORD;
    }
    try {
      await pipeline(Readable.from(records()), createGzip({ level: 6 }), new SealStream(key, aad, head), createWriteStream(tmp, { mode: 0o600 }));
      renameSync(tmp, join(dir, name));
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
    this.ctx.log.info(`backup: ${name} made, ${files.length} files`);
  }

  /** Every file a backup carries: the bots' folder (`bots/`) and AppuBot's own data (`data/`). */
  private collect(): { abs: string; rel: string; st: Stats }[] {
    const { dataDir, botsRoot, filesDir } = this.ctx.paths;
    const out: { abs: string; rel: string; st: Stats }[] = [];
    const ours = (abs: string) => basename(abs).endsWith(BACKUP_EXT) || /\.tmp$/.test(abs);
    if (existsSync(botsRoot)) {
      for (const f of walk(botsRoot, (abs, rel, isDir) => {
        if (!rel.includes('/') && !carriedBotTop(rel)) return false;
        return isDir ? !EXCLUDED_BOT_DIRS.has(basename(abs)) : !ours(abs);
      })) out.push({ ...f, rel: `bots/${f.rel}` });
    }
    // the store's backups and set-aside copies stay out (the chats' own files keep any name)
    const sidecar = (abs: string) => !abs.startsWith(filesDir + sep) && isStoreSidecar(basename(abs));
    for (const f of walk(dataDir, (abs, rel, isDir) => {
      if (!rel.includes('/')) return carriedTop(rel, isDir) && (isDir || !sidecar(abs));
      return isDir || (!ours(abs) && !sidecar(abs));
    })) out.push({ ...f, rel: `data/${f.rel}` });
    return out;
  }

  /** A Vault file with its secrets opened (to go inside the sealed backup only); one that can't be opened stays sealed. */
  private openVault(text: string): string {
    const box = this.ctx.deps.secretBox;
    const raw = JSON.parse(text) as { items?: { secrets?: Record<string, Sealed> }[] };
    for (const item of raw.items ?? []) {
      for (const [f, s] of Object.entries(item.secrets ?? {})) {
        if (!s?.enc || !box) continue;
        try { item.secrets![f] = { v: box.decrypt(s.v) }; } catch (e) { this.ctx.log.warn('backup: a Vault secret could not be opened', errMsg(e)); }
      }
    }
    return JSON.stringify(raw, null, 2);
  }

  private freeName(at: number): string {
    const d = new Date(at);
    const p = (n: number) => String(n).padStart(2, '0');
    const base = `appubot-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
    let name = `${base}${BACKUP_EXT}`;
    for (let i = 2; existsSync(join(this.folder(), name)); i++) name = `${base}-${i}${BACKUP_EXT}`;
    return name;
  }

  /** Only the newest `keep` stay. */
  private prune(): void {
    const keep = this.config.get().keep;
    for (const b of this.list().slice(keep)) {
      try { rmSync(join(this.folder(), b.id), { force: true }); } catch (e) { this.ctx.log.warn('backup: an old backup could not be removed', errMsg(e)); }
    }
  }

  private pathOf(id: string): string {
    if (basename(id) !== id || !id.endsWith(BACKUP_EXT)) throw new RpcError('invalid_params', t('main.backup.notBackup'));
    const p = join(this.folder(), id);
    if (!existsSync(p)) throw new RpcError('not_found', t('main.backup.notBackup'));
    return p;
  }

  /* ------------------------------------------------------------- schedule */

  private nextAt(): number | undefined {
    const c = this.config.get();
    if (c.every === 'off' || !c.password) return undefined;
    const due = (c.lastAt ?? 0) + EVERY_MS[c.every];
    return c.lastError && c.lastTryAt ? Math.max(due, c.lastTryAt + RETRY_MS) : due;
  }

  private async tick(): Promise<void> {
    const next = this.nextAt();
    if (next === undefined || this.running || Date.now() < next) return;
    await this.run(true).catch(() => undefined);
  }

  /* ---------------------------------------------------------------- helpers */

  private changed(): BackupStatus {
    const s = this.status();
    this.ctx.bus.emit('backup.status', s);
    return s;
  }

  private seal(plain: string): Sealed {
    const box = this.ctx.deps.secretBox;
    return box ? { v: box.encrypt(plain), enc: true } : { v: plain };
  }

  private open(s: Sealed): string {
    if (!s.enc) return s.v;
    const box = this.ctx.deps.secretBox;
    if (!box) throw new RpcError('internal', t('main.backup.noPassword'));
    return box.decrypt(s.v);
  }
}

/** Opens and unpacks a backup into `root`; how many files it held. */
export async function unpack(src: string, password: string, root: string): Promise<number> {
  const { head, aad, offset } = readHead(src);
  const key = await deriveKey(password, head.kdf);
  mkdirSync(root, { recursive: true });
  const out = new UnpackStream(root);
  await pipeline(createReadStream(src, { start: offset, highWaterMark: 1024 * 1024 }), new OpenStream(key, aad, head), createGunzip(), out);
  return out.files;
}

function backupError(e: unknown): RpcError {
  if (e instanceof RpcError) return e;
  if (e instanceof BackupFileError) {
    return new RpcError('invalid_params', t(e.kind === 'wrongPassword' ? 'main.backup.wrongPassword' : e.kind === 'damaged' ? 'main.backup.damaged' : 'main.backup.notBackup'));
  }
  // gunzip failing after the frames opened can only be a file made wrong
  const code = (e as NodeJS.ErrnoException)?.code;
  if (code === 'Z_DATA_ERROR' || code === 'Z_BUF_ERROR') return new RpcError('invalid_params', t('main.backup.damaged'));
  if (code === 'ENOENT') return new RpcError('not_found', t('main.backup.notBackup'));
  return new RpcError('internal', t('main.backup.failed', { error: errMsg(e) }));
}

/* ------------------------------------------------------------ putting back */

/** Moves a file or folder, copying where a rename can't cross disks. */
function move(from: string, to: string): void {
  try { renameSync(from, to); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    cpSync(from, to, { recursive: true, preserveTimestamps: true });
    rmSync(from, { recursive: true, force: true });
  }
}

/**
 * Paths the backup's computer wrote into AppuBot's records (a bot's folder, a chat file's place), moved to this
 * computer's: a string that is `from` or starts with it and a separator becomes `to` and the rest, in `to`'s
 * separators.
 */
export function movePaths(value: unknown, pairs: { from: string; to: string }[]): unknown {
  const ordered = pairs.filter((p) => p.from && p.from !== p.to).sort((a, b) => b.from.length - a.from.length);
  if (!ordered.length) return value;
  const fix = (v: unknown): unknown => {
    if (typeof v === 'string') {
      for (const { from, to } of ordered) {
        if (v === from) return to;
        if (v.startsWith(from) && (v[from.length] === '/' || v[from.length] === '\\')) return to + v.slice(from.length).replace(/[\\/]/g, to.includes('\\') && !to.includes('/') ? '\\' : '/');
      }
      return v;
    }
    if (Array.isArray(v)) return v.map(fix);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)]));
    return v;
  };
  return fix(value);
}

/**
 * At start, before anything reads the data: a restore that was unpacked and checked (`restore-staging/ready.json`)
 * is put in place. What it replaces moves to `before-restore/` (the previous such copy goes); half an unpacking
 * (no `ready.json`) is thrown away. Never throws: AppuBot starts either way.
 */
export function applyPendingRestore(paths: CorePaths, log: Logger): boolean {
  const { dataDir, botsRoot } = paths;
  const staging = join(dataDir, STAGING);
  if (!existsSync(staging)) return false;
  try {
    if (!existsSync(join(staging, READY))) { rmSync(staging, { recursive: true, force: true }); return false; }
    const manifest = JSON.parse(readFileSync(join(staging, MANIFEST), 'utf8')) as Manifest;
    const before = join(dataDir, BEFORE);
    rmSync(before, { recursive: true, force: true });
    mkdirSync(join(before, 'data'), { recursive: true });
    mkdirSync(join(before, 'bots'), { recursive: true });
    for (const name of readdirSync(dataDir)) {
      const isDir = statSync(join(dataDir, name)).isDirectory();
      if (carriedTop(name, isDir)) move(join(dataDir, name), join(before, 'data', name));
    }
    mkdirSync(botsRoot, { recursive: true });
    for (const name of readdirSync(botsRoot)) if (carriedBotTop(name)) move(join(botsRoot, name), join(before, 'bots', name));
    const from = (sub: string, to: string) => {
      const dir = join(staging, sub);
      if (!existsSync(dir)) return;
      for (const name of readdirSync(dir)) if (!existsSync(join(to, name))) move(join(dir, name), join(to, name));
    };
    from('data', dataDir);
    from('bots', botsRoot);
    const pairs = [
      { from: manifest.filesDir, to: paths.filesDir },
      { from: manifest.botsRoot, to: botsRoot },
      { from: manifest.dataDir, to: dataDir },
    ];
    for (const name of readdirSync(dataDir)) {
      if (!name.endsWith('.json') || !carriedTop(name, false)) continue;
      const file = join(dataDir, name);
      try {
        const value = JSON.parse(readFileSync(file, 'utf8')) as unknown;
        const moved = movePaths(value, pairs);
        if (JSON.stringify(moved) !== JSON.stringify(value)) writeFileSync(file, JSON.stringify(moved, null, 2));
      } catch { /* not JSON: as it is */ }
    }
    rmSync(staging, { recursive: true, force: true });
    log.info(`backup: restored the backup of ${new Date(manifest.createdAt).toISOString()}; what it replaced is in ${before}`);
    return true;
  } catch (e) {
    log.error('backup: putting a restore in place failed', errMsg(e));
    return false;
  }
}
