/**
 * Memory turns run in the user's own chat, unseen, and the agent titles its session from everything said in it, so a
 * chat that opened with "hi" came out named "Appu Memory Summary" (2026-12-01). From its first memory turn a chat
 * keeps the title it has, and titles that came from memory turns before go back to "New thread", once.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { DEFAULT_TITLE } from './threads';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-memory-titles-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
  });
  await core.start();
  bot = core.services.bots.create({ name: 'Appu', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const get = (id: string): Thread => core.services.threads.require(id);

async function say(threadId: string, text: string): Promise<void> {
  runtime.reply = () => 'Hello.';
  const { agentMessageId } = core.services.chat.send({ threadId, text, attachments: [], images: [] });
  await vi.waitFor(() => expect(core.services.threads.messages(threadId).find((m) => m.id === agentMessageId)?.status).toBe('complete'), { timeout: 5000 });
  await vi.waitFor(() => expect(get(threadId).status).toBe('idle'));
  runtime.reply = null;
}

describe('a chat’s title and the memory turns in it', () => {
  it('takes the agent’s title before any memory turn; the bot\'s main thread keeps its name', async () => {
    const main = core.services.threads.chatFor(bot.id);
    await say(main.id, 'hello');
    runtime.hooks.onTurnOp(get(main.id).acpSessionId!, { op: 'title', title: 'Hello there' });
    expect(get(main.id).title).toBe(bot.name);
    const t = core.services.chat.startThread(bot.id);
    expect(t.id).not.toBe(main.id);
    await say(t.id, 'plan a trip to Goa');
    runtime.hooks.onTurnOp(get(t.id).acpSessionId!, { op: 'title', title: 'Goa trip plan' });
    expect(get(t.id).title).toBe('Goa trip plan');
    expect(get(t.id).memoryTurns).toBeFalsy();
  });

  it('keeps its title when the agent names it after a memory turn', async () => {
    const t = core.services.chat.startThread(bot.id);
    await say(t.id, 'hi');
    const sid = get(t.id).acpSessionId!;
    runtime.reply = (text) => (text.includes('moved on from this thread') ? '- Says hi a lot' : undefined);
    core.services.chat.startThread(bot.id);
    await vi.waitFor(() => expect(core.services.bots.getMemory(bot.id).memory).toContain('Says hi a lot'));
    runtime.reply = null;
    // the agent's title comes a moment after the turn that made it
    runtime.hooks.onTurnOp(sid, { op: 'title', title: 'Appu Memory Summary' });
    expect(get(t.id).memoryTurns).toBe(true);
    expect(get(t.id).title).not.toBe('Appu Memory Summary');
  });

  it('puts titles from earlier memory turns back to "New thread", once, and hides no thread', async () => {
    const leaked = core.services.chat.startThread(bot.id);
    await say(leaked.id, 'hi');
    core.services.threads.update(leaked.id, { title: 'Appu Memory Summary' }, false);
    const asked = core.services.chat.startThread(bot.id);
    await say(asked.id, 'teach me the memory palace trick');
    core.services.threads.update(asked.id, { title: 'Memory palace basics' }, false);
    const count = core.services.threads.list({ limit: 1000 }).length;

    rmSync(join(root, 'data', 'memory-titles-reset'), { force: true });
    expect(core.services.threads.resetMemoryTitles()).toBe(1);
    expect(get(leaked.id).title).toBe(DEFAULT_TITLE);
    expect(get(leaked.id).memoryTurns).toBe(true);
    expect(get(asked.id).title).toBe('Memory palace basics');
    expect(core.services.threads.list({ limit: 1000 })).toHaveLength(count);
    expect(existsSync(join(root, 'data', 'memory-titles-reset'))).toBe(true);

    // a title the user gives it later stays
    core.services.threads.rename(leaked.id, 'Memory lane');
    expect(core.services.threads.resetMemoryTitles()).toBe(0);
    expect(get(leaked.id).title).toBe('Memory lane');
  });
});
