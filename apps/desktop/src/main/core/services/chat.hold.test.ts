/**
 * Held messages: a bot that asks first (`Bot.backupAsk`, the default without backups) keeps a person's message whose
 * model is at its usage limit until they send it to another model or the limit resets, and says so once per agent.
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
let shown: string[] = [];

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

async function start(): Promise<Core> {
  root = mkdtempSync(join(tmpdir(), 'appubot-hold-'));
  shown = [];
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async (title: string) => { shown.push(title); return { shown: true }; },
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
const CODEX = { providerId: 'codex', modelId: 'm1' };

type Recheck = { recheckHold(id: string): Promise<void> };

/** a bot on Claude Code with no backups whose first turn hits the limit; the next message is the one held */
async function setUp() {
  const c = await start();
  const bot = c.services.bots.list()[0]!;
  c.services.bots.update(bot.id, { providerId: 'claude-code', backups: [] });
  const thread = c.services.threads.chatFor(bot.id);
  const asked: string[] = [];
  let limited = true;
  runtime.reply = (_text, sid) => {
    const provider = runtime.sessions.get(sid)!.providerId;
    asked.push(provider);
    if (provider === 'claude-code' && limited) throw new Error(LIMIT);
    return `Answered on ${provider}.`;
  };
  const replies = () => c.services.threads.messages(thread.id).filter((m) => m.role === 'agent' && m.via === 'desktop');
  const send = async (text: string): Promise<Message> => {
    const before = new Set(replies().map((m) => m.id));
    const mine = () => replies().find((m) => !before.has(m.id));
    c.services.chat.send({ threadId: thread.id, text, attachments: [], images: [] }, 'desktop');
    await until(() => !!mine() && mine()!.status !== 'streaming' && c.services.threads.get(thread.id)!.status !== 'running');
    return mine()!;
  };
  const sendHeld = async (text: string): Promise<Message> => {
    const before = replies().length;
    const { userMessage } = c.services.chat.send({ threadId: thread.id, text, attachments: [], images: [] }, 'desktop');
    await until(() => !!c.services.threads.get(thread.id)!.held);
    expect(replies()).toHaveLength(before);
    return userMessage;
  };
  const answered = (provider: string) => until(() => said(replies().at(-1)!) === `Answered on ${provider}.` && replies().at(-1)!.status === 'complete');
  await send('first');
  return { c, bot, thread, asked, send, sendHeld, answered, lift: () => { limited = false; } };
}

const said = (m: Message) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');

describe('held messages', () => {
  it('holds a message whose model is at its limit, and tells the person once', async () => {
    const { c, thread, asked, sendHeld } = await setUp();
    const msg = await sendHeld('second');
    const held = c.services.threads.get(thread.id)!.held!;
    expect(held).toMatchObject({ messageId: msg.id, providerId: 'claude-code' });
    expect(held.waiting).toBeUndefined();
    // never sent to the model known to be out
    expect(asked).toEqual(['claude-code']);
    expect(shown.filter((s) => /usage limit/.test(s))).toHaveLength(1);
    // one more waiting behind it: no second notice
    c.services.chat.send({ threadId: thread.id, text: 'third', attachments: [], images: [] }, 'desktop');
    expect(c.services.chat.hasQueued(thread.id)).toBe(true);
    expect(shown.filter((s) => /usage limit/.test(s))).toHaveLength(1);
  });

  it('sends it to the model the person picks, and stays there while its own is out', async () => {
    const { c, bot, thread, asked, sendHeld, send, answered } = await setUp();
    await sendHeld('second');
    await c.services.chat.answerHold({ threadId: thread.id, action: 'send', to: CODEX }, 'owner');
    await answered('codex');
    const now = c.services.threads.get(thread.id)!;
    expect(now.held).toBeUndefined();
    expect(now.providerId).toBe('codex');
    expect(now.fallback).toMatchObject({ providerId: 'claude-code', reason: 'limit' });
    expect(said(await send('third'))).toBe('Answered on codex.');
    expect(asked).toEqual(['claude-code', 'codex', 'codex']);
    // asked once: the bot's settings stay as they were
    expect(c.services.bots.get(bot.id)!.backupAsk).toBeUndefined();
    expect(c.services.bots.get(bot.id)!.backups).toEqual([]);
  });

  it('remembers the pick: the bot switches by itself from then on', async () => {
    const { c, bot, thread, sendHeld, answered } = await setUp();
    await sendHeld('second');
    await c.services.chat.answerHold({ threadId: thread.id, action: 'send', to: CODEX, remember: true }, 'owner');
    await answered('codex');
    expect(c.services.bots.get(bot.id)).toMatchObject({ backupAsk: false, backups: [CODEX] });
  });

  it('a device with limited rights sends it without changing the bot', async () => {
    const { c, bot, thread, sendHeld, answered } = await setUp();
    await sendHeld('second');
    await c.services.chat.answerHold({ threadId: thread.id, action: 'send', to: CODEX, remember: true }, 'limited');
    await answered('codex');
    expect(c.services.bots.get(bot.id)!.backupAsk).toBeUndefined();
  });

  it('waits for the reset when asked, then goes on its own model', async () => {
    const { c, thread, asked, sendHeld, answered, lift } = await setUp();
    const msg = await sendHeld('second');
    await c.services.chat.answerHold({ threadId: thread.id, action: 'wait' }, 'owner');
    expect(c.services.threads.get(thread.id)!.held).toMatchObject({ messageId: msg.id, waiting: true });
    lift();
    // past the 15 minutes a limit's model is passed over for: the check due then sends it
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 16 * 60_000 });
    await (c.services.chat as unknown as Recheck).recheckHold(thread.id);
    await answered('claude-code');
    expect(c.services.threads.get(thread.id)!.held).toBeUndefined();
    expect(asked).toEqual(['claude-code', 'claude-code']);
  });

  it('holds it again when the limit is still out at the check', async () => {
    const { c, thread, asked, sendHeld } = await setUp();
    const msg = await sendHeld('second');
    const since = c.services.threads.get(thread.id)!.held!.since;
    await (c.services.chat as unknown as Recheck).recheckHold(thread.id);
    await until(() => !c.services.chat.isBusy(thread.id));
    expect(c.services.threads.get(thread.id)!.held).toMatchObject({ messageId: msg.id, since });
    expect(asked).toEqual(['claude-code']);
  });

  it('Stop drops a held message and what waits behind it', async () => {
    const { c, thread, sendHeld } = await setUp();
    await sendHeld('second');
    c.services.chat.send({ threadId: thread.id, text: 'third', attachments: [], images: [] }, 'desktop');
    await c.services.chat.cancel(thread.id);
    expect(c.services.threads.get(thread.id)!.held).toBeUndefined();
    expect(c.services.chat.hasQueued(thread.id)).toBe(false);
    await expect(c.services.chat.answerHold({ threadId: thread.id, action: 'wait' }, 'owner')).rejects.toThrow(/not found/);
  });

  it('a bot with backups switches by itself; asking first keeps the backup it is on', async () => {
    const { c, bot, thread, send } = await setUp();
    c.services.bots.update(bot.id, { backups: [CODEX] });
    expect(said(await send('second'))).toBe('Answered on codex.');
    c.services.bots.update(bot.id, { backupAsk: true });
    expect(said(await send('third'))).toBe('Answered on codex.');
    expect(c.services.threads.get(thread.id)!.held).toBeUndefined();
  });
});
