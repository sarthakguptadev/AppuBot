/**
 * A bot's main thread (`Bot.mainThreadId`): made with the bot and named after it, where turns that name no thread go,
 * never renamed or deleted on its own. A bot from before main threads gets one at start and keeps its chats as they
 * were. The threads a turn starts share one "started" line there; its side threads' caps count per run, so it can go
 * on starting them for good; near a full context its next session starts fresh, primed with its recent turns.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SIDE_THREAD_DEFAULTS, ThreadSchema, type Message } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const until = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };
const dirs: string[] = [];
const cores: Core[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop().catch(() => undefined);
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function boot(root?: string): Promise<{ core: Core; runtime: FakeRuntime; root: string }> {
  const dir = root ?? mkdtempSync(join(tmpdir(), 'appubot-main-'));
  if (!root) dirs.push(dir);
  let runtime!: FakeRuntime;
  const core = createCore({
    paths: { dataDir: join(dir, 'data'), botsRoot: join(dir, 'bots'), filesDir: join(dir, 'data', 'files'), logsDir: join(dir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: () => [], helperTransport: () => null, sideThreads: true,
  });
  cores.push(core);
  await core.start();
  await core.services.providers.refresh();
  return { core, runtime, root: dir };
}

const textOf = (m: Message | undefined) => m?.parts.map((p) => (p.type === 'text' || p.type === 'system' ? p.text : '')).join('');

describe('a bot\'s main thread', () => {
  it('is made with the bot and named after it, takes turns that name no thread, stays, and goes with its bot', async () => {
    const { core } = await boot();
    const s = core.services;
    const bot = s.bots.create({ name: 'Ada', providerId: 'claude-code' });
    const main = s.threads.mainOf(bot.id)!;
    expect(main).toMatchObject({ botId: bot.id, title: 'Ada' });
    expect(s.bots.require(bot.id).mainThreadId).toBe(main.id);
    expect(s.threads.chatFor(bot.id).id).toBe(main.id);
    const sent = s.chat.send({ botId: bot.id, text: 'hello', attachments: [], images: [] }, 'desktop');
    expect(sent.userMessage.threadId).toBe(main.id);
    // its name is the bot's, whatever is said in it
    expect(s.threads.require(main.id).title).toBe('Ada');
    expect(() => s.threads.rename(main.id, 'Mine')).toThrow(expect.objectContaining({ code: 'not_allowed' }));
    await expect(s.threads.delete(main.id)).rejects.toMatchObject({ code: 'not_allowed' });
    s.bots.update(bot.id, { name: 'Ada Two' });
    expect(s.threads.require(main.id).title).toBe('Ada Two');
    // another chat (an older app's New thread) is a chat like any
    const other = s.chat.startThread(bot.id);
    expect(other.id).not.toBe(main.id);
    expect(s.threads.rename(other.id, 'Taxes').title).toBe('Taxes');
    await s.bots.delete(bot.id, false);
    expect(s.threads.get(main.id)).toBeUndefined();
  });

  it('archives a thread that is done, never main nor one still going, takes it back out, and unarchives it when it goes again', async () => {
    const { core } = await boot();
    const s = core.services;
    const bot = s.bots.create({ name: 'Ada', providerId: 'claude-code' });
    const main = s.threads.mainOf(bot.id)!;
    expect(() => s.threads.archive(main.id, true)).toThrow(expect.objectContaining({ code: 'not_allowed' }));
    s.chat.send({ botId: bot.id, text: 'hello', attachments: [], images: [] }, 'desktop');
    const other = s.chat.startThread(bot.id);
    const at = s.threads.require(other.id).updatedAt;
    const archived = s.threads.archive(other.id, true);
    expect(archived.archivedAt).toBeGreaterThan(0);
    // not activity: it keeps its place
    expect(archived.updatedAt).toBe(at);
    expect(s.threads.archive(other.id, false).archivedAt).toBeUndefined();
    s.threads.archive(other.id, true);
    s.threads.update(other.id, { status: 'running' });
    expect(s.threads.require(other.id).archivedAt).toBeUndefined();
    expect(() => s.threads.archive(other.id, true)).toThrow(expect.objectContaining({ code: 'invalid_params' }));
  });

  it('comes to a bot from before main threads at start; its chats stay as they were', async () => {
    const first = await boot();
    const s = first.core.services;
    const bot = s.bots.list()[0]!;
    // the bot as an older version left it: no main thread, two chats of its own
    first.core.ctx.store.bots.update((l) => l.map((b) => (b.id === bot.id ? { ...b, mainThreadId: undefined } : b)));
    const old = s.threads.mainOf(bot.id);
    expect(old).toBeUndefined();
    const now = Date.now();
    for (const [id, title, status] of [['thr_a', 'Taxes', 'idle'], ['thr_b', 'Goa trip', 'idle']] as const) {
      first.core.ctx.store.threads.put(ThreadSchema.parse({ id, botId: bot.id, title, status, providerId: bot.providerId, cwd: bot.workspace, createdAt: now - 1000, updatedAt: now - 1000, lastActiveAt: now - 1000 }));
      s.threads.addMessage({ id: `${id}_m`, threadId: id, role: 'user', parts: [{ type: 'text', text: `about ${title}` }], status: 'complete', via: 'desktop', createdAt: now - 1000, updatedAt: now - 1000 });
    }
    const before = s.threads.list({ botId: bot.id, limit: 100 }).filter((t) => t.id === 'thr_a' || t.id === 'thr_b').map((t) => ({ id: t.id, title: t.title, task: t.task }));
    first.core.ctx.store.flush();
    await first.core.stop();

    const again = await boot(first.root);
    const s2 = again.core.services;
    const main = s2.threads.mainOf(bot.id)!;
    expect(['thr_a', 'thr_b']).not.toContain(main.id);
    expect(s2.threads.messages(main.id)).toHaveLength(0);
    expect(s2.threads.list({ botId: bot.id, limit: 100 }).filter((t) => t.id === 'thr_a' || t.id === 'thr_b').map((t) => ({ id: t.id, title: t.title, task: t.task }))).toEqual(before);
    expect(textOf(s2.threads.messages('thr_a')[0])).toBe('about Taxes');
  });

  it('gathers the threads one turn starts on one line, and counts its side threads\' caps per run', async () => {
    const { core } = await boot();
    const s = core.services;
    s.settings.update({ threads: { ...SIDE_THREAD_DEFAULTS, perTask: 2 } });
    const bot = s.bots.list()[0]!;
    const main = s.threads.mainFor(bot.id);
    const start = (title: string) => s.tasks.startSide({ parentId: main.id, title, brief: `Look into ${title}` }, 'desktop');
    const a = start('MacBook Air');
    // a report after it (the apps don't draw those) doesn't split the line
    s.threads.addMessage({ id: 'm_rep', threadId: main.id, role: 'agent', parts: [{ type: 'system', level: 'info', text: 'Done', task: { threadId: 'th_x', reportId: 'rep_x', status: 'done', title: 'X' } }], status: 'complete', via: 'system', createdAt: Date.now(), updatedAt: Date.now() });
    const b = start('Zenbook');
    const lines = s.threads.messages(main.id).filter((m) => m.via === 'system' && m.parts[0]?.type === 'system' && m.parts[0].started);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.parts).toEqual([{ type: 'system', level: 'info', text: 'Started: MacBook Air, Zenbook', started: { threadIds: [a.id, b.id] } }]);
    let last = s.threads.messages(main.id).at(-1)!;
    // two going: this run is full
    expect(() => start('Yoga')).toThrow(expect.objectContaining({ code: 'task_full' }));
    // once they're done, the next start begins a new run
    for (const t of [a, b]) s.tasks.act(t.id, 'stop');
    await until(() => [a, b].every((t) => s.threads.get(t.id)?.task?.state === 'stopped'));
    s.threads.addMessage({ id: 'm_user', threadId: main.id, role: 'user', parts: [{ type: 'text', text: 'and the Yoga?' }], status: 'complete', via: 'desktop', createdAt: Date.now(), updatedAt: Date.now() });
    const c = start('Yoga');
    last = s.threads.messages(main.id).at(-1)!;
    expect(last.parts[0]).toMatchObject({ type: 'system', started: { threadIds: [c.id] } });
    s.tasks.act(c.id, 'stop');
    s.settings.update({ threads: undefined });
  });

  it('starts a fresh session near a full context, primed with its recent turns', async () => {
    const { core, runtime } = await boot();
    const s = core.services;
    const bot = s.bots.list()[0]!;
    const main = s.threads.mainFor(bot.id);
    runtime.reply = () => 'Done.';
    const turn = async (text: string) => {
      const r = s.chat.send({ threadId: main.id, text, attachments: [], images: [] }, 'desktop');
      await until(() => s.threads.findMessage(main.id, r.agentMessageId)?.status === 'complete');
    };
    await turn('first ask');
    const sid = s.threads.require(main.id).acpSessionId!;
    expect(sid).toBeTruthy();
    s.threads.update(main.id, { context: { used: 90_000, size: 100_000 } }, false);
    const created = runtime.created.length;
    const prompts = runtime.prompts.length;
    await turn('second ask');
    expect(runtime.created.length).toBe(created + 1);
    expect(runtime.created.at(-1)!.resumeSessionId).toBeUndefined();
    const blocks = runtime.prompts.slice(prompts).map((p) => p.blocks.map((x) => (x.type === 'text' ? x.text : '')).join('\n')).join('\n');
    expect(blocks).toContain('<conversation-so-far>');
    expect(blocks).toContain('User: first ask');
    const now = s.threads.require(main.id);
    expect(now.acpSessionId).not.toBe(sid);
    // under the mark: the same session goes on
    s.threads.update(main.id, { context: { used: 10_000, size: 100_000 } }, false);
    const more = runtime.created.length;
    await turn('third ask');
    expect(runtime.created.length).toBe(more);
  });
});
