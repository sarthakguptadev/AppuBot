/**
 * Settings › Storage (`storage.summary` / `storage.clean`): how much room AppuBot takes, and clearing out what's old
 * (files and logs past their age). Every file a chat shows lives in `<filesDir>/<id>/` (FilesService); one older
 * than `settings.storage.filesDays` is deleted with its record (0 keeps them), and so is a folder no record names any
 * more (the registry keeps the newest 5000, so the gateway can't serve an older one anyway). AppuBot's own daily log
 * files (`appubot-YYYY-MM-DD.log`) go after `logsDays`. Runs a few minutes after launch, twice a day, and when the
 * settings change. `storage.list` / `storage.remove` show what a part holds and delete what's picked there: files
 * and downloaded agents through their own services (the Library's delete, Agents' remove), voice models through
 * Voice's, and log files as they are.
 */
import { readdir, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { DEFAULT_VOICE_TTS_MODEL, isCloudHearer, isCloudReader, providerBase, type MethodResult, type Settings, type StorageEntry, type StorageItem, type StoragePartId, type StorageSummary, type VoiceModelId } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { checked, mayUse, seesFile, type Caller } from '../memberAccess';
import { NATIVE_AGENTS } from './nativeInstall';
import { errMsg, RpcError } from '../util';
import { CLOUD_FILES_DIR, cloudFilesSize, copyBytes, sweepCloudFiles } from './cloudFiles';

const DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_SWEEP_MS = 3 * 60 * 1000;
const SWEEP_EVERY_MS = 12 * 60 * 60 * 1000;
/** a folder without a record is left this long: a file being stored writes its folder before its record */
const ORPHAN_GRACE_MS = DAY_MS;
const LOG_FILE = /^appubot-\d{4}-\d{2}-\d{2}\.log$/;

const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

/** bytes and files under `dir` (symlinks not followed), yielding now and then so a big folder never blocks */
export async function folderSize(dir: string): Promise<{ bytes: number; count: number }> {
  let bytes = 0, count = 0, seen = 0;
  const walk = async (d: string): Promise<void> => {
    let entries;
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) {
        try { bytes += (await stat(p)).size; count++; } catch { /* gone meanwhile */ }
      }
      if (++seen % 500 === 0) await tick();
    }
  };
  await walk(dir);
  return { bytes, count };
}

export class StorageService {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<StorageSummary>;
  private cleanedAt?: number;
  private freedBytes?: number;

  constructor(private ctx: CoreCtx) {
    ctx.s.settings.onChange((next, prev) => {
      const a = next.storage, b = prev.storage;
      // a shorter keep takes effect now, not at the next sweep
      if ((a.filesDays && a.filesDays !== b.filesDays) || a.logsDays !== b.logsDays || (a.cloudCopyMb ?? 0) < (b.cloudCopyMb ?? 0)) void this.clean().catch(() => undefined);
    });
  }

  start(): void {
    const run = (ms: number) => {
      this.timer = setTimeout(() => { void this.clean().catch(() => undefined).finally(() => run(SWEEP_EVERY_MS)); }, ms);
      this.timer.unref?.();
    };
    run(FIRST_SWEEP_MS);
  }

  stop(): void { clearTimeout(this.timer); }

  async summary(): Promise<StorageSummary> {
    const { dataDir, filesDir, logsDir } = this.ctx.paths;
    const measure = async (id: StorageItem['id'], path: string, withCount = false): Promise<StorageItem> => {
      const { bytes, count } = await folderSize(path);
      return withCount ? { id, bytes, count, path } : { id, bytes, path };
    };
    const items = [
      await measure('files', filesDir, true),
      await measure('logs', logsDir, true),
      await measure('voice', join(dataDir, 'voice-models')),
      await measure('agents', join(dataDir, 'agents')),
    ];
    // the files item counts what chats show, not the files inside their folders
    items[0] = { ...items[0]!, count: this.ctx.store.files.get().length };
    // the pages and files kept of AppuBot computers (only where there are some: a cloud computer keeps none)
    const cloudRoot = join(dataDir, CLOUD_FILES_DIR);
    const cloud = cloudFilesSize(cloudRoot);
    return { items, ...(cloud.count ? { cloudCopies: { ...cloud, path: cloudRoot } } : {}), cleanedAt: this.cleanedAt, freedBytes: this.freedBytes };
  }

  /** What one part holds, each with its size: files and logs newest first, voice models and agents biggest first. */
  async list(part: StoragePartId, caller: Caller = { role: 'owner' }): Promise<StorageEntry[]> {
    const out = part === 'files' ? this.fileEntries(caller)
      : part === 'voice' ? this.voiceEntries()
        : part === 'agents' ? await this.agentEntries(caller)
          : await this.logEntries();
    return part === 'files' || part === 'logs' ? out.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)) : out.sort((a, b) => b.bytes - a.bytes);
  }

  /**
   * Deletes the picked entries of a part, one by one, the way their own pages do; what went and what didn't. On a
   * team's computer a person deletes only files of chats they see, and nothing else unless they are an admin.
   */
  async remove(part: StoragePartId, ids: string[], caller: Caller = { role: 'owner' }): Promise<MethodResult<'storage.remove'>> {
    const team = checked(caller);
    if (team && part !== 'files' && caller.role !== 'owner') throw new RpcError('forbidden', 'Only an admin can delete that on this computer.');
    const removed: string[] = [];
    const failed: string[] = [];
    let error: string | undefined;
    const fail = (id: string, e?: unknown) => { failed.push(id); if (e !== undefined) error ??= errMsg(e); };
    if (part === 'files') {
      const mine = ids.filter((id) => { const f = this.ctx.store.files.get().find((r) => r.id === id); return !team || (!!f && seesFile(this.ctx, f, caller)); });
      for (const id of ids) if (!mine.includes(id)) fail(id);
      if (mine.length) {
        const r = await this.ctx.s.files.remove(mine);
        removed.push(...r.deleted);
        failed.push(...r.failed);
      }
    } else if (part === 'voice') {
      const known = new Set(this.ctx.s.voice.status().models.map((m) => m.id as string));
      for (const id of ids) {
        if (!known.has(id)) { fail(id); continue; }
        try { await this.ctx.s.voice.remove(id as VoiceModelId); removed.push(id); } catch (e) { fail(id, e); }
      }
      this.ctx.bus.emit('voice.status', this.ctx.s.voice.status());
    } else if (part === 'agents') {
      const root = join(this.ctx.paths.dataDir, 'agents');
      for (const id of ids) {
        if (!plainName(id)) { fail(id); continue; }
        try {
          const added = this.addedAgent(id);
          if (added) await this.ctx.s.providers.delete(added.id);
          else if ((NATIVE_AGENTS as readonly string[]).includes(id)) await this.ctx.s.providers.removeDownload(id);
          else await rm(join(root, id), { recursive: true, force: true });
          removed.push(id);
        } catch (e) { fail(id, e); }
      }
    } else {
      const dir = this.ctx.paths.logsDir;
      for (const id of ids) {
        if (!plainName(id)) { fail(id); continue; }
        try { await rm(join(dir, id), { recursive: true, force: true }); removed.push(id); } catch (e) { fail(id, e); }
      }
    }
    if (removed.length) this.ctx.log.info(`storage: removed ${removed.length} of ${part}`);
    return { removed, failed, ...(error ? { error } : {}), summary: await this.summary() };
  }

  /** the chats' files a caller sees, with their chat */
  private fileEntries(caller: Caller): StorageEntry[] {
    const out: StorageEntry[] = [];
    for (const r of this.ctx.store.files.get()) {
      const t = r.threadId ? this.ctx.s.threads.get(r.threadId) : undefined;
      if (!seesFile(this.ctx, r, caller)) continue;
      out.push({
        id: r.id, name: r.name, bytes: r.size, at: r.createdAt,
        ...(t ? { threadId: t.id, botId: t.botId, ...(t.title ? { chat: t.title } : {}) } : {}),
      });
    }
    return out;
  }

  /** the voice models downloaded here; the ones voice hears or reads with now are in use */
  private voiceEntries(): StorageEntry[] {
    const st = this.ctx.s.voice.status();
    const v = this.ctx.s.settings.get().voice;
    const used = new Set<string>([
      ...(st.supported && !isCloudHearer(v.hearWith) ? [v.sttModel] : []),
      ...(!isCloudReader(v.readWith) ? [v.ttsModel ?? DEFAULT_VOICE_TTS_MODEL] : []),
    ]);
    return st.models.filter((m) => m.phase === 'ready').map((m) => ({ id: m.id, name: m.name, bytes: m.bytes, ...(used.has(m.id) ? { inUse: true } : {}) }));
  }

  /** an agent added from the registry whose download is `<dataDir>/agents/<name>` */
  private addedAgent(name: string) {
    const dir = join(this.ctx.paths.dataDir, 'agents', name);
    return this.ctx.store.providers.get().find((p) => p.registry?.id === name && p.command.startsWith(dir));
  }

  /** each folder under `<dataDir>/agents`: an added agent's, a built-in's own download, or one left behind; the bots on it */
  private async agentEntries(caller: Caller): Promise<StorageEntry[]> {
    const root = join(this.ctx.paths.dataDir, 'agents');
    let names: string[];
    try { names = await readdir(root); } catch { return []; }
    const bots = this.ctx.s.bots.list();
    const specs = this.ctx.runtime.getProviders();
    const out: StorageEntry[] = [];
    for (const name of names) {
      const p = join(root, name);
      let st;
      try { st = await stat(p); } catch { continue; }
      if (!st.isDirectory()) continue;
      const added = this.addedAgent(name);
      const providerId = added?.id ?? ((NATIVE_AGENTS as readonly string[]).includes(name) ? name : undefined);
      const users = providerId ? bots.filter((b) => providerBase(b.providerId) === providerId) : [];
      const on = users.filter((b) => mayUse(b, caller)).map((b) => b.name);
      const { bytes } = await folderSize(p);
      out.push({
        id: name, name: added?.name ?? specs.find((x) => x.id === providerId)?.name ?? name, bytes, at: st.mtimeMs,
        ...(users.length ? { inUse: true, ...(on.length ? { bots: on } : {}) } : {}),
      });
    }
    return out;
  }

  /** what is in the logs folder, each file (or folder) on its own */
  private async logEntries(): Promise<StorageEntry[]> {
    const dir = this.ctx.paths.logsDir;
    let names: string[];
    try { names = await readdir(dir); } catch { return []; }
    const out: StorageEntry[] = [];
    for (const name of names) {
      const p = join(dir, name);
      try {
        const st = await stat(p);
        const bytes = st.isDirectory() ? (await folderSize(p)).bytes : st.size;
        out.push({ id: name, name, bytes, at: st.mtimeMs });
      } catch { /* gone meanwhile */ }
    }
    return out;
  }

  /** One clean-up at a time; a call while one runs gets its result. */
  clean(): Promise<StorageSummary> {
    this.running ??= this.sweep().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async sweep(): Promise<StorageSummary> {
    const settings: Settings['storage'] = this.ctx.s.settings.get().storage;
    const now = Date.now();
    let freed = 0;
    freed += await this.sweepFiles(settings.filesDays, now);
    freed += await this.sweepLogs(settings.logsDays, now);
    freed += sweepCloudFiles(join(this.ctx.paths.dataDir, CLOUD_FILES_DIR), { maxBytes: copyBytes(settings.cloudCopyMb), now }).freed;
    this.cleanedAt = now;
    this.freedBytes = freed;
    if (freed) this.ctx.log.info(`storage: freed ${Math.round(freed / 1024)} KB`);
    return this.summary();
  }

  private async sweepFiles(days: number, now: number): Promise<number> {
    const dir = this.ctx.paths.filesDir;
    const records = this.ctx.store.files.get();
    const cutoff = days > 0 ? now - days * DAY_MS : -Infinity;
    const old = new Set(records.filter((r) => r.createdAt < cutoff).map((r) => r.id));
    const kept = new Set(records.filter((r) => !old.has(r.id)).map((r) => r.id));
    let names: string[];
    try { names = await readdir(dir); } catch { return 0; }
    let freed = 0;
    for (const name of names) {
      if (kept.has(name)) continue;
      const p = join(dir, name);
      try {
        const st = await stat(p);
        if (!st.isDirectory()) continue;
        if (!old.has(name) && now - st.mtimeMs < ORPHAN_GRACE_MS) continue;
        const { bytes } = await folderSize(p);
        await rm(p, { recursive: true, force: true });
        freed += bytes;
      } catch (e) { this.ctx.log.warn(`storage: couldn't remove ${p}`, errMsg(e)); }
    }
    if (old.size) this.ctx.store.files.update((l) => l.filter((r) => !old.has(r.id)));
    return freed;
  }

  private async sweepLogs(days: number, now: number): Promise<number> {
    const dir = this.ctx.paths.logsDir;
    const cutoff = now - days * DAY_MS;
    let names: string[];
    try { names = await readdir(dir); } catch { return 0; }
    let freed = 0;
    for (const name of names) {
      if (!LOG_FILE.test(name)) continue;
      const p = join(dir, name);
      try {
        const st = await stat(p);
        if (st.mtimeMs >= cutoff) continue;
        await rm(p, { force: true });
        freed += st.size;
      } catch (e) { this.ctx.log.warn(`storage: couldn't remove ${p}`, errMsg(e)); }
    }
    return freed;
  }
}

/** a name inside a folder, never a path out of it */
const plainName = (name: string): boolean => name === basename(name) && name !== '.' && name !== '..' && !name.includes('\\');
