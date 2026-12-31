/**
 * Where the app runs apart from the user the bots run as (`CoreDeps.userFiles`), every file a bot names, and every one
 * the app reads from a bot's folder by itself, is opened through it: here one that allows some files and refuses others.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { RuntimeHooks } from '@appubot/agent-runtime';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from './app';
import { FakeRuntime } from './testing/fakeRuntime';
import { plainFiles, type UserFiles } from './userFiles';
import { silentLogger } from './util';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let core: Core;
let root: string;
let kept: string;
let bot: Bot;
let thread: Thread;
let hooks: RuntimeHooks;
const a = () => ({ threadId: thread.id, botId: bot.id });
const mine = (name: string) => join(root, 'in', name);

/** opens anything but what is in `kept`, by the file's real place */
const files: UserFiles = (() => {
  const real = (p: string) => { try { return realpathSync(p); } catch { return p; } };
  const allow = (p: string) => { if (real(p).startsWith(kept)) throw Object.assign(new Error(`EACCES: permission denied, open '${p}'`), { code: 'EACCES' }); };
  return {
    read: async (p) => { allow(p); return plainFiles.read(p); },
    readSync: (p) => { allow(p); return plainFiles.readSync(p); },
    write: async (p, text) => { allow(p); return plainFiles.write(p, text); },
    copySync: (from, to) => { allow(from); plainFiles.copySync(from, to); },
    lend: async (p) => { allow(p); return plainFiles.lend(p); },
    ownSync: (p) => { allow(p); return plainFiles.ownSync(p); },
  };
})();

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(homedir(), '.appubot-user-files-test-')));
  kept = join(root, 'kept');
  mkdirSync(kept);
  mkdirSync(join(root, 'in'));
  for (const dir of [kept, join(root, 'in')]) {
    writeFileSync(join(dir, 'note.txt'), 'words');
    writeFileSync(join(dir, 'dot.png'), PNG);
    writeFileSync(join(dir, 'song.mp3'), 'sound');
    writeFileSync(join(dir, 'table.csv'), 'a,b\n1,2\n');
  }
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (h) => { hooks = h; return new FakeRuntime(h); },
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test', log: silentLogger, validate: true, port: 0, quiet: true, userFiles: files,
  });
  await core.start();
  bot = core.services.bots.create({ name: 'Clerk', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  thread = core.services.threads.chatFor(bot.id);
});
afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

// only a cloud computer's gateway passes these, so there is none on Windows
describe.skipIf(process.platform === 'win32')('files opened as the bots’ own user', () => {
  it('are what an agent asks to read and write', async () => {
    expect(await hooks.files!.readText(mine('note.txt'))).toBe('words');
    await hooks.files!.writeText(mine('new/one.txt'), 'made');
    expect(readFileSync(mine('new/one.txt'), 'utf8')).toBe('made');
    await expect(hooks.files!.readText(join(kept, 'note.txt'))).rejects.toThrow(/EACCES/);
    await expect(hooks.files!.writeText(join(kept, 'planted.txt'), 'x')).rejects.toThrow(/EACCES/);
    expect(existsSync(join(kept, 'planted.txt'))).toBe(false);
  });

  it('are what a bot sends', () => {
    const { agentBridge } = core.services;
    expect(agentBridge.sendFile(a(), mine('note.txt')).size).toBe(5);
    expect(() => agentBridge.sendFile(a(), join(kept, 'note.txt'))).toThrow(/EACCES/);
  });

  it('are the pictures, tables and cards it names', async () => {
    const { agentBridge, documents, dashboard } = core.services;
    await agentBridge.showPage(a(), 'Mine', `<img src="${mine('dot.png')}">`);
    await expect(agentBridge.showPage(a(), 'Not mine', `<img src="${join(kept, 'dot.png')}">`)).rejects.toThrow(/EACCES/);
    const doc = (at: string) => documents.create(a(), { format: 'docx', title: 'Doc', content: `![a](${at})` } as Parameters<typeof documents.create>[1]);
    expect((await doc(mine('dot.png'))).skipped ?? []).toEqual([]);
    expect((await doc(join(kept, 'dot.png'))).skipped?.[0]).toMatch(/EACCES/);
    const ask = (at: string) => documents.query(a(), { data: { t: at }, sql: 'SELECT a FROM t', limit: 10 });
    expect(JSON.stringify(await ask(mine('table.csv')))).toContain('1');
    await expect(ask(join(kept, 'table.csv'))).rejects.toThrow(/Couldn't read/);
    const card = (at: string) => dashboard.agentSet(a(), { kind: 'image', title: 'Card', data: { path: at } } as Parameters<typeof dashboard.agentSet>[1]);
    card(mine('dot.png'));
    expect(() => card(join(kept, 'dot.png'))).toThrow(/EACCES/);
    await expect(agentBridge.transcribe(a(), join(kept, 'song.mp3'))).rejects.toThrow(/EACCES/);
  });

  it('are the bot’s skills and memory', () => {
    const { skills, bots } = core.services;
    skills.save(bot.id, 'greet', 'Says hello', '1. Say hello');
    expect(skills.get(bot.id, 'greet').body).toBe('1. Say hello');
    const dir = join(bot.workspace, '.claude', 'skills', 'other');
    mkdirSync(dir, { recursive: true });
    symlinkSync(join(kept, 'note.txt'), join(dir, 'SKILL.md'));
    expect(() => skills.get(bot.id, 'other')).toThrow(/EACCES/);
    expect(skills.list(bot.id).map((s) => s.name)).toEqual(['greet']);
    const { path } = bots.getMemory(bot.id);
    rmSync(path);
    symlinkSync(join(kept, 'note.txt'), path);
    expect(() => bots.getMemory(bot.id)).toThrow(/EACCES/);
  });
});
