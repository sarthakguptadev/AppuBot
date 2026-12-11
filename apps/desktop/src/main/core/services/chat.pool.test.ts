/**
 * Switching accounts at a usage limit (`Settings.accountPools`): a turn whose account is at its limit carries on with
 * the same model on the agent's next signed-in account, before any backup and without holding the message, unless
 * the agent's switch is off.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Message } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core | undefined;
let runtime: FakeRuntime;
let root: string | undefined;

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

async function start(): Promise<Core> {
  root = mkdtempSync(join(tmpdir(), 'appubot-pool-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    homeDir: join(root, 'home'), version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  return core;
}

afterEach(async () => {
  vi.useRealTimers();
  await core?.stop();
  core = undefined;
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  root = undefined;
});

const LIMIT = "You've hit your limit · resets 3pm";
const said = (m: Message) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');

/** a bot on Claude Code with no backups and a second Claude Code account; its first account is at its limit */
async function setUp() {
  const c = await start();
  const work = await c.services.providers.addProfile({ of: 'claude-code', name: 'Work' });
  const bot = c.services.bots.list()[0]!;
  c.services.bots.update(bot.id, { providerId: 'claude-code', modelId: 'm1', backups: [] });
  const thread = c.services.threads.chatFor(bot.id);
  const asked: string[] = [];
  runtime.reply = (_text, sid) => {
    const provider = runtime.sessions.get(sid)!.providerId;
    asked.push(provider);
    if (provider === 'claude-code') throw new Error(LIMIT);
    return `Answered on ${provider}.`;
  };
  const replies = () => c.services.threads.messages(thread.id).filter((m) => m.role === 'agent' && m.via === 'desktop');
  const send = async (text: string): Promise<Message> => {
    const before = new Set(replies().map((m) => m.id));
    const mine = () => replies().find((m) => !before.has(m.id));
    c.services.chat.send({ threadId: thread.id, text, attachments: [], images: [] }, 'desktop');
    await until(() => (!!mine() && mine()!.status !== 'streaming' && c.services.threads.get(thread.id)!.status !== 'running') || !!c.services.threads.get(thread.id)!.held);
    return mine()!;
  };
  return { c, work, thread, asked, send };
}

describe('switching accounts at a limit', () => {
  it('carries on with the same model on the next account, and stays there without holding the next message', async () => {
    const { c, work, thread, asked, send } = await setUp();
    expect(said(await send('first'))).toBe(`Answered on ${work.id}.`);
    const now = c.services.threads.get(thread.id)!;
    expect(now).toMatchObject({ providerId: work.id, modelId: 'm1', fallback: { providerId: 'claude-code', reason: 'limit' } });
    expect(said(await send('second'))).toBe(`Answered on ${work.id}.`);
    expect(c.services.threads.get(thread.id)!.held).toBeUndefined();
    expect(asked).toEqual(['claude-code', work.id, work.id]);
  });

  it('doesn’t switch when the agent’s switch is off: the next message waits for the person', async () => {
    const { c, thread, asked, send } = await setUp();
    c.services.settings.update({ accountPools: { 'claude-code': { off: true } } });
    await send('first');
    expect(c.services.threads.get(thread.id)!.providerId).toBe('claude-code');
    c.services.chat.send({ threadId: thread.id, text: 'second', attachments: [], images: [] }, 'desktop');
    await until(() => !!c.services.threads.get(thread.id)!.held);
    expect(asked).toEqual(['claude-code']);
  });
});
