/**
 * A chat whose agent can't start never sits empty and silent: a signed-out agent says nothing until it signs in and
 * then the new bot says hello; a start that fails is the chat's `startError`, which Try again clears once it starts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
/** the bot's hellos: AppuBot's own turns in its chat (its prompt is never stored, its reply is) */
const greetings = (c: Core, botId: string): number => c.services.threads.history(botId, { limit: 20 }).messages.filter((m) => m.role === 'agent' && m.via === 'system' && m.status === 'complete').length;

async function start(): Promise<Core> {
  root = mkdtempSync(join(tmpdir(), 'appubot-start-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  core.services.settings.update({ onboarded: true });
  runtime.reply = () => 'Hi, I’m new here.';
  return core;
}

afterEach(async () => {
  await core?.stop();
  core = undefined;
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  root = undefined;
});

describe('a new bot on an agent that can’t start', () => {
  it('on a signed-out agent says nothing, then says hello once the agent signs in', async () => {
    const c = await start();
    runtime.logins.set('claude-code', 'logged_out');
    await c.services.providers.refresh(['claude-code']);
    const bot = c.services.bots.create({ name: 'Helper', providerId: 'claude-code', job: 'Answers email' });
    c.services.chat.greet(bot.id);
    await new Promise((r) => setTimeout(r, 300));
    expect(c.services.threads.history(bot.id, { limit: 5 }).messages).toHaveLength(0);
    expect(greetings(c, bot.id)).toBe(0);

    // signed in elsewhere (a terminal, Settings › Agents): the next check sees it and the bot greets
    runtime.logins.set('claude-code', 'logged_in');
    await c.services.providers.refresh(['claude-code']);
    await until(() => c.services.threads.history(bot.id, { limit: 5 }).messages.some((m) => m.role === 'agent' && m.status === 'complete'));
    expect(greetings(c, bot.id)).toBe(1);
  });

  it('a start that fails is the chat’s startError, and Try again clears it and greets once it starts', async () => {
    const c = await start();
    runtime.failStart = new Error('spawn claude ENOENT');
    const bot = c.services.bots.create({ name: 'Helper', providerId: 'claude-code', job: 'Answers email' });
    const thread = c.services.threads.chatFor(bot.id);
    c.services.chat.warm(bot.id, thread.id);
    await until(() => !!c.services.threads.get(thread.id)?.startError);
    const failed = c.services.threads.get(thread.id)!.startError!;
    expect(failed).toMatchObject({ message: 'spawn claude ENOENT', providerId: 'claude-code' });

    // still failing: a newer startError, and no greeting
    await c.services.chat.retryStart(bot.id, thread.id);
    expect(c.services.threads.get(thread.id)!.startError!.at).toBeGreaterThanOrEqual(failed.at);
    expect(greetings(c, bot.id)).toBe(0);

    runtime.failStart = null;
    await c.services.chat.retryStart(bot.id, thread.id);
    expect(c.services.threads.get(thread.id)!.startError).toBeUndefined();
    await until(() => c.services.threads.history(bot.id, { limit: 5 }).messages.some((m) => m.role === 'agent' && m.status === 'complete'));
    expect(greetings(c, bot.id)).toBe(1);
  });

  it('a chat that couldn’t start starts again once its agent signs in', async () => {
    const c = await start();
    runtime.logins.set('claude-code', 'logged_out');
    await c.services.providers.refresh(['claude-code']);
    runtime.failStart = new Error('Authentication required');
    const bot = c.services.bots.create({ name: 'Helper', providerId: 'claude-code' });
    const thread = c.services.threads.chatFor(bot.id);
    c.services.chat.warm(bot.id, thread.id);
    await until(() => !!c.services.threads.get(thread.id)?.startError);

    runtime.failStart = null;
    runtime.logins.set('claude-code', 'logged_in');
    await c.services.providers.refresh(['claude-code']);
    await until(() => c.services.threads.history(bot.id, { limit: 5 }).messages.some((m) => m.role === 'agent' && m.status === 'complete'));
    expect(c.services.threads.get(thread.id)!.startError).toBeUndefined();
  });

  it('moved to another agent, a bot nobody has talked to says hello there', async () => {
    const c = await start();
    runtime.logins.set('claude-code', 'logged_out');
    await c.services.providers.refresh(['claude-code']);
    const bot = c.services.bots.create({ name: 'Helper', providerId: 'claude-code' });
    c.services.chat.greet(bot.id);
    await new Promise((r) => setTimeout(r, 200));
    expect(greetings(c, bot.id)).toBe(0);
    await c.services.providers.refresh(['codex']);
    c.services.bots.update(bot.id, { providerId: 'codex' });
    await until(() => c.services.threads.history(bot.id, { limit: 5 }).messages.some((m) => m.role === 'agent' && m.status === 'complete'));
    expect(greetings(c, bot.id)).toBe(1);
    expect(c.services.threads.chatFor(bot.id).providerId).toBe('codex');
  });
});
