/**
 * Backups: the sealed file opens only with its password and only whole (a changed byte, a dropped frame or a file cut
 * short is refused), a backup carries the bots' folders, AppuBot's records and the Vault while leaving this computer's
 * secrets and Chromium's files out, the schedule's settings and the newest-N rule hold, and a restore (here, or on a
 * computer with other folders) puts everything back as AppuBot starts again.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomBytes } from 'node:crypto';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { checkRole } from '../handlers';
import { BackupFileError, OpenStream, SealStream, deriveKey, headBytes, newHead, safeRelative } from './backupFile';
import { carriedTop, movePaths } from './backup';

/** what the disk says is free (as it is unless a test sets it) */
const disk = vi.hoisted(() => ({ free: undefined as number | undefined }));
vi.mock('node:fs/promises', async (real) => {
  const fs = await real<typeof import('node:fs/promises')>();
  return { ...fs, statfs: async (p: string) => (disk.free === undefined ? fs.statfs(p) : { blocks: 20 * 1024 ** 3, bavail: disk.free, bsize: 1 }) };
});

const FAST = { N: 2 ** 10, r: 8, p: 1 };

async function seal(plain: Buffer, password: string): Promise<{ file: Buffer; head: ReturnType<typeof newHead> }> {
  const head = newHead({ createdAt: 1 }, FAST);
  const key = await deriveKey(password, head.kdf);
  const out: Buffer[] = [];
  await pipeline(Readable.from([plain]), new SealStream(key, headBytes(head), head), new Writable({ write(c, _e, cb) { out.push(c as Buffer); cb(); } }));
  return { file: Buffer.concat(out), head };
}

async function open(file: Buffer, password: string, head: ReturnType<typeof newHead>): Promise<Buffer> {
  const aad = headBytes(head);
  const key = await deriveKey(password, head.kdf);
  const out: Buffer[] = [];
  await pipeline(Readable.from([file.subarray(aad.length)]), new OpenStream(key, aad, head), new Writable({ write(c, _e, cb) { out.push(c as Buffer); cb(); } }));
  return Buffer.concat(out);
}

describe('the sealed file', () => {
  const plain = randomBytes(2 * 1024 * 1024 + 12345);

  it('opens whole with its password, across frames', async () => {
    const { file, head } = await seal(plain, 'correct horse');
    expect(file.includes(plain.subarray(1000, 1064))).toBe(false);
    expect((await open(file, 'correct horse', head)).equals(plain)).toBe(true);
  });

  it('says a wrong password apart from a damaged file', async () => {
    const { file, head } = await seal(plain, 'correct horse');
    await expect(open(file, 'wrong horse', head)).rejects.toMatchObject({ kind: 'wrongPassword' });
    const changed = Buffer.from(file);
    changed.writeUInt8(changed.readUInt8(changed.length - 100) ^ 1, changed.length - 100);
    await expect(open(changed, 'correct horse', head)).rejects.toMatchObject({ kind: 'damaged' });
    // the last frame dropped: the one before it was never sealed as the last
    const aad = headBytes(head);
    const firstTwo = (() => {
      let o = aad.length;
      for (let i = 0; i < 2; i++) o += 4 + file.readUInt32BE(o);
      return file.subarray(0, o);
    })();
    await expect(open(firstTwo, 'correct horse', head)).rejects.toBeInstanceOf(BackupFileError);
  });

  it('authenticates its head', async () => {
    const { file, head } = await seal(plain, 'pw-12345678');
    await expect(open(file, 'pw-12345678', { ...head, createdAt: 2 })).rejects.toMatchObject({ kind: 'wrongPassword' });
  });

  it('refuses paths that would leave the folder it unpacks into', () => {
    for (const bad of ['../x', '/etc/passwd', 'a/../../b', 'C:/x', 'a\\b', '', 'a//b']) expect(safeRelative(bad), bad).toBeNull();
    expect(safeRelative('data/threads/t1.json')).toBe('data/threads/t1.json');
  });

  it('refuses a key that would cost too much', async () => {
    await expect(deriveKey('x', { name: 'scrypt', N: 2 ** 24, r: 8, p: 1, salt: 'AAAA' })).rejects.toMatchObject({ kind: 'notBackup' });
  });
});

describe('what a backup carries', () => {
  it('leaves Chromium, secrets and its own files out of the data folder', () => {
    for (const name of ['GPUCache', 'Local Storage', 'Cookies', 'blob_storage', 'agent-keys.json', 'apps.json', 'devices.json', 'backup.json', 'x.tmp']) expect(carriedTop(name, false), name).toBe(false);
    for (const name of ['backups', 'before-restore', 'restore-staging', 'logs', 'agents']) expect(carriedTop(name, true), name).toBe(false);
    for (const name of ['messengers.json', 'api.json', 'mcp-access.json', 'password-managers.json', 'cloud-account.json', 'cloud-device.json', 'mac-link.json', 'desktop-control.json']) expect(carriedTop(name, false), name).toBe(false);
    for (const name of ['whatsapp', 'browsers', 'members', 'login-links', 'live-call']) expect(carriedTop(name, true), name).toBe(false);
    for (const name of ['bots.json', 'settings.json', 'vault.json', 'routines.json', 'channels.json']) expect(carriedTop(name, false), name).toBe(true);
    for (const name of ['threads', 'files']) expect(carriedTop(name, true), name).toBe(true);
  });

  it('moves the old computer\'s paths to this one\'s', () => {
    const moved = movePaths({ a: '/old/AppuBot/bot', b: ['/old/data/files/f1/x.png'], c: '/old/AppuBotx', d: 'C:\\Users\\me\\AppuBot\\b' }, [
      { from: '/old/AppuBot', to: '/new/AppuBot' }, { from: '/old/data', to: '/new/data' }, { from: 'C:\\Users\\me\\AppuBot', to: '/new/AppuBot' },
    ]) as Record<string, unknown>;
    expect(moved).toEqual({ a: '/new/AppuBot/bot', b: ['/new/data/files/f1/x.png'], c: '/old/AppuBotx', d: '/new/AppuBot/b' });
  });
});

describe('roles', () => {
  it('keeps backups from team members, and files and folders to the computer\'s own window', () => {
    expect(() => checkRole('backup.run', {}, { role: 'full', deviceId: 'd', member: 'm1' } as never)).toThrow();
    expect(() => checkRole('backup.run', {}, { role: 'full', deviceId: 'd' } as never)).not.toThrow();
    expect(() => checkRole('backup.restore', { path: '/x', password: 'p' }, { role: 'full', deviceId: 'd' } as never)).toThrow();
    expect(() => checkRole('backup.configure', { folder: '/x' }, { role: 'full', deviceId: 'd' } as never)).toThrow();
    expect(() => checkRole('backup.restore', { path: '/x', password: 'p' }, { role: 'owner', deviceId: 'desktop' } as never)).not.toThrow();
    expect(() => checkRole('backup.run', {}, { role: 'limited', deviceId: 'd' } as never)).toThrow();
  });
});

/* --------------------------------------------------------------- the service */

const box = {
  encrypt: (s: string) => `sealed:${Buffer.from(s).toString('base64')}`,
  decrypt: (s: string) => { if (!s.startsWith('sealed:')) throw new Error('not sealed'); return Buffer.from(s.slice(7), 'base64').toString(); },
};

const roots: string[] = [];
const cores: Core[] = [];
afterEach(async () => {
  disk.free = undefined;
  for (const c of cores.splice(0)) await c.stop().catch(() => undefined);
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function makeCore(root: string, relaunch?: () => void): Core {
  const dataDir = join(root, 'data');
  const core = createCore({
    paths: { dataDir, botsRoot: join(root, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(dataDir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, secretBox: box,
    ...(relaunch ? { relaunch } : {}),
  });
  cores.push(core);
  return core;
}

async function started(root: string, relaunch?: () => void): Promise<Core> {
  const c = makeCore(root, relaunch);
  await c.start();
  return c;
}

function newRoot(): string {
  const r = mkdtempSync(join(tmpdir(), 'appubot-backup-'));
  roots.push(r);
  return r;
}

describe('backups on a computer', () => {
  it('needs a password, then makes one sealed file with everything and lists it', async () => {
    const root = newRoot();
    const core = await started(root);
    const s = core.services.backup;
    await expect(s.run()).rejects.toThrow(/password/i);
    const bot = core.services.bots.list()[0]!;
    writeFileSync(join(bot.workspace, 'MEMORY.md'), '# Memory\n- likes tea in the morning\n');
    core.services.vault.save({ kind: 'login', name: 'Mail', site: 'mail.example', username: 'me', secrets: { password: 'hunter2-secret' } });
    writeFileSync(join(root, 'data', 'agent-keys.json'), '{"k":"sk-agent-key"}');
    mkdirSync(join(root, 'data', 'GPUCache'), { recursive: true });
    writeFileSync(join(root, 'data', 'GPUCache', 'data_0'), 'chromium');
    s.configure({ password: 'a long password', every: 'day', keep: 3 });
    expect(readFileSync(join(root, 'data', 'backup.json'), 'utf8')).not.toContain('a long password');
    const st = await s.run();
    expect(st.lastAt).toBeGreaterThan(0);
    expect(st.lastError).toBeUndefined();
    expect(st.backups).toHaveLength(1);
    expect(st.backups[0]).toMatchObject({ computer: 'Test Mac', auto: false });
    expect(st.nextAt).toBe(st.lastAt! + 24 * 3600_000);
    const bytes = readFileSync(join(s.folder(), st.backups[0]!.id));
    for (const plain of ['likes tea', 'hunter2-secret', 'Mail', 'sk-agent-key']) expect(bytes.includes(Buffer.from(plain)), plain).toBe(false);
  }, 30_000);

  it('keeps only the newest N', async () => {
    const root = newRoot();
    const core = await started(root);
    const s = core.services.backup;
    s.configure({ password: 'a long password', keep: 2 });
    for (let i = 0; i < 3; i++) await s.run();
    expect(s.list()).toHaveLength(2);
    s.configure({ keep: 1 });
    expect(s.list()).toHaveLength(1);
    expect(readdirSync(s.folder()).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  }, 30_000);

  it('is never begun, by hand or on the schedule, when it would leave the disk nearly full', async () => {
    const root = newRoot();
    const core = await started(root);
    const s = core.services.backup;
    writeFileSync(join(core.services.bots.list()[0]!.workspace, 'film.bin'), Buffer.alloc(3_000_000));
    s.configure({ password: 'a long password', every: 'day' });
    disk.free = 1024 ** 3 + 2_900_000;
    const words = /^Not enough free space: this needs 1\.1 GB, and 1\.0 GB is free\.$/;
    await expect(s.run()).rejects.toMatchObject({ code: 'no_space', message: expect.stringMatching(words) });
    expect(s.status()).toMatchObject({ backups: [], running: false, lastError: expect.stringMatching(words) });
    s.configure({ password: 'a long password' });
    await (s as unknown as { tick(): Promise<void> }).tick();
    expect(s.status()).toMatchObject({ backups: [], lastError: expect.stringMatching(words) });
    expect(readdirSync(s.folder())).toEqual([]);
    disk.free = 1024 ** 3 + 6_000_000;
    expect((await s.run()).backups).toHaveLength(1);
    // on a computer of one person the download is the backup itself, which takes no more room
    disk.free = 0;
    expect((await s.download(s.list()[0]!.id)).size).toBe(s.list()[0]!.size);
  }, 30_000);

  it('refuses a wrong password and changes nothing', async () => {
    const root = newRoot();
    const relaunch = vi.fn();
    const core = await started(root, relaunch);
    const s = core.services.backup;
    s.configure({ password: 'a long password' });
    const { backups: [b] } = await s.run();
    await expect(s.restore({ id: b!.id, password: 'not it at all' })).rejects.toThrow(/Wrong password/);
    expect(existsSync(join(root, 'data', 'restore-staging'))).toBe(false);
    expect(relaunch).not.toHaveBeenCalled();
  }, 30_000);

  it('puts a backup back as AppuBot starts again, and keeps what it replaced aside', async () => {
    const root = newRoot();
    const relaunch = vi.fn();
    const core = await started(root, relaunch);
    const s = core.services.backup;
    const bot = core.services.bots.list()[0]!;
    writeFileSync(join(bot.workspace, 'MEMORY.md'), 'before backup');
    s.configure({ password: 'a long password' });
    const { backups: [b] } = await s.run();
    writeFileSync(join(bot.workspace, 'MEMORY.md'), 'after backup');
    core.services.bots.create({ name: 'Made later' } as never);
    expect(await s.restore({ id: b!.id, password: 'a long password' })).toEqual({ restarting: true });
    await new Promise((r) => setTimeout(r, 400));
    expect(relaunch).toHaveBeenCalledOnce();
    await core.stop();
    cores.splice(cores.indexOf(core), 1);
    const again = await started(root);
    expect(readFileSync(join(bot.workspace, 'MEMORY.md'), 'utf8')).toBe('before backup');
    expect(again.services.bots.list().map((x) => x.name)).not.toContain('Made later');
    expect(readFileSync(join(root, 'data', 'before-restore', 'bots', bot.slug, 'MEMORY.md'), 'utf8')).toBe('after backup');
    expect(again.services.backup.list()).toHaveLength(1);
    expect(existsSync(join(root, 'data', 'restore-staging'))).toBe(false);
  }, 30_000);

  it('carries no sign-ins: a restore leaves this computer\'s WhatsApp, browsers and members\' logins as they are', async () => {
    const root = newRoot();
    const core = await started(root, vi.fn());
    const s = core.services.backup;
    const signIns = ['whatsapp/wa_1/creds.json', 'browsers/profiles/bot_1/Default/Cookies', 'members/user_1/home/.claude.json', 'login-links/link.txt'];
    for (const f of signIns) {
      mkdirSync(join(root, 'data', f, '..'), { recursive: true });
      writeFileSync(join(root, 'data', f), 'at backup');
    }
    s.configure({ password: 'a long password' });
    const { backups: [b] } = await s.run();
    for (const f of signIns) writeFileSync(join(root, 'data', f), 'this computer\'s own');
    expect(await s.restore({ id: b!.id, password: 'a long password' })).toEqual({ restarting: true });
    await new Promise((r) => setTimeout(r, 400));
    await core.stop();
    cores.splice(cores.indexOf(core), 1);
    await started(root);
    for (const f of signIns) expect(readFileSync(join(root, 'data', f), 'utf8'), f).toBe('this computer\'s own');
    for (const f of signIns) expect(existsSync(join(root, 'data', 'before-restore', f)), f).toBe(false);
  }, 30_000);

  it('moves to another computer with other folders, the Vault sealed again there', async () => {
    const from = newRoot();
    const a = await started(from);
    const bot = a.services.bots.list()[0]!;
    writeFileSync(join(bot.workspace, 'MEMORY.md'), 'travels');
    a.services.vault.save({ kind: 'login', name: 'Mail', site: 'mail.example', username: 'me', secrets: { password: 'hunter2-secret' } });
    a.services.backup.configure({ password: 'a long password' });
    const { backups: [b] } = await a.services.backup.run();
    const file = readFileSync(join(a.services.backup.folder(), b!.id));

    const to = newRoot();
    const relaunch = vi.fn();
    const c = await started(to, relaunch);
    const up = c.services.files.upload(new Uint8Array(file), b!.id, 'application/octet-stream');
    await c.services.backup.restore({ fileId: up.id, password: 'a long password' });
    await new Promise((r) => setTimeout(r, 400));
    expect(relaunch).toHaveBeenCalledOnce();
    await c.stop();
    cores.splice(cores.indexOf(c), 1);
    const d = await started(to);
    const moved = d.services.bots.list().find((x) => x.id === bot.id)!;
    expect(moved.workspace).toBe(join(to, 'bots', bot.slug));
    expect(readFileSync(join(moved.workspace, 'MEMORY.md'), 'utf8')).toBe('travels');
    const item = d.services.vault.list().items.find((i) => i.name === 'Mail')!;
    expect(d.services.vault.reveal(item.id, 'password').value).toBe('hunter2-secret');
    expect(readFileSync(join(to, 'data', 'vault.json'), 'utf8')).not.toContain('hunter2-secret');
  }, 30_000);
});
