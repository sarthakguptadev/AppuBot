/** `Bot.starter`: the bot this computer made by itself is marked until something in it is the person's. */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId, type Bot, type Message } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const roots: string[] = [];
const cores: Core[] = [];
afterEach(async () => {
  for (const c of cores.splice(0)) await c.stop();
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const root = (): string => { const r = mkdtempSync(join(tmpdir(), 'appubot-starter-')); roots.push(r); return r; };

async function open(dir: string): Promise<Core> {
  const dataDir = join(dir, 'data');
  const c = createCore({
    paths: { dataDir, botsRoot: join(dir, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(dataDir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, homeDir: join(dir, 'home'),
  });
  cores.push(c);
  await c.start();
  return c;
}
const only = (c: Core): Bot => c.services.bots.list()[0]!;
const settled = () => new Promise((r) => setTimeout(r, 0));
const said = (threadId: string): Message => ({ id: newId('msg'), threadId, role: 'user', parts: [{ type: 'text', text: 'hi' }], status: 'complete', via: 'desktop', rev: 1, createdAt: 1, updatedAt: 1 });

/** each way something in it becomes the person's */
const ways: [string, (c: Core, b: Bot) => void][] = [
  ['a word said', (c, b) => { const m = said(c.services.threads.mainFor(b.id).id); c.ctx.store.threads.setMessages(m.threadId, [m]); c.ctx.bus.emit('message.created', m); }],
  ['a new name', (c, b) => { c.services.bots.update(b.id, { name: 'Ada' }); }],
  ['another look', (c, b) => { c.services.bots.update(b.id, { shape: 'square' }); }],
  ['instructions', (c, b) => { c.services.bots.update(b.id, { instructions: 'Be brief.' }); }],
  ['an effort of its own', (c, b) => { c.services.bots.update(b.id, { effort: 'high' }); }],
  ['pinned', (c, b) => { c.services.bots.update(b.id, { pinned: true }); }],
  ['a routine', (c, b) => { c.services.routines.create({ botId: b.id, name: 'Morning', prompt: 'Go', schedule: '0 9 * * *', enabled: false, deliverTo: 'notify' }); }],
  ['a group', (c, b) => { c.services.groups.create({ name: 'Crew', botIds: [b.id] }); }],
];

describe('the bot this computer made by itself', () => {
  it('is marked, and stays so across a restart and as Settings change under it', async () => {
    const dir = root();
    const c = await open(dir);
    expect(only(c)).toMatchObject({ name: 'Appu', starter: true });
    await c.services.settings.update({ defaultEffort: 'low' });
    await settled();
    expect(only(c)).toMatchObject({ effort: 'low', starter: true });
    await c.stop();
    cores.length = 0;
    expect(only(await open(dir)).starter).toBe(true);
  });

  it('stays marked when it only spoke by itself, until what it asked is answered', async () => {
    const c = await open(root());
    const threadId = c.services.threads.mainFor(only(c).id).id;
    const own = (parts: Message['parts'], status: Message['status'] = 'complete'): Message => ({ ...said(threadId), role: 'agent', parts, status });
    const hear = async (list: Message[]) => { c.ctx.store.threads.setMessages(threadId, list); c.ctx.bus.emit('message.created', list.at(-1)!); await settled(); return only(c).starter; };
    const failed = own([{ type: 'text', text: 'Authentication required' }], 'error');
    const asks = { type: 'question' as const, questionId: 'q_1', question: 'What first?', options: ['Plan'] };
    expect(await hear([failed])).toBe(true);
    expect(await hear([failed, own([{ type: 'text', text: 'Hi, I’m Appu.' }, asks])])).toBe(true);
    expect(await hear([failed, own([{ type: 'text', text: 'Hi, I’m Appu.' }, { ...asks, answer: 'Plan' }])])).toBeUndefined();
  });

  for (const [name, act] of ways) {
    it(`${name} makes it the person’s, told to the windows, and it stays theirs`, async () => {
      const dir = root();
      const c = await open(dir);
      const told: unknown[] = [];
      c.ctx.bus.on((e) => { if (e.event === 'bot.updated') told.push((e.payload as Bot).starter); });
      act(c, only(c));
      await settled();
      expect(only(c).starter).toBeUndefined();
      expect(told.at(-1)).toBeUndefined();
      expect(told.length).toBeGreaterThan(0);
      await c.stop();
      cores.length = 0;
      expect(only(await open(dir)).starter).toBeUndefined();
    });
  }

  it('a file or a memory put in its folder counts from the next look', async () => {
    for (const [file, text] of [['notes.txt', 'mine'], ['inbox/a.txt', 'mine'], ['MEMORY.md', '# Memory\n- likes tea\n']] as const) {
      const c = await open(root());
      writeFileSync(join(only(c).workspace, file), text);
      expect(c.services.botBundle.exportable().bots[0]!.bot.starter).toBeUndefined();
    }
  });

  it('a bot the person makes is never marked, whatever its name', async () => {
    const c = await open(root());
    const b = c.services.bots.create({ name: 'Appu', providerId: 'claude-code' });
    await settled();
    expect(c.services.bots.get(b.id)!.starter).toBeUndefined();
    expect(c.services.bots.list().filter((x) => x.starter)).toHaveLength(1);
  });
});
