/**
 * Citation marks in a bot's reply (protocol citations.ts): the apps never get them, not even half of one while the
 * reply streams in, and the message keeps none.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Message, Thread } from '@appubot/protocol';
import type { TurnOp } from '@appubot/agent-runtime';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;
let thread: Thread;
const events: { event: string; payload: Record<string, unknown> }[] = [];

const make = (dir: string): Core => createCore({
  paths: { dataDir: join(dir, 'data'), botsRoot: join(dir, 'bots'), filesDir: join(dir, 'data', 'files'), logsDir: join(dir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
  version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
});
const text = (m: Message | undefined): string => (m?.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('|');
const messages = (): Message[] => core.services.threads.messages(thread.id, { limit: 50 });
const idle = () => vi.waitFor(() => expect(core.services.threads.require(thread.id).status).toBe('idle'));

/** One turn whose agent sends these ops; returns the reply as the computer keeps it, and the events it sent for it. */
async function turn(ops: TurnOp[], ends: 'end_turn' | 'cancelled' | 'max_tokens' = 'end_turn'): Promise<{ reply: Message; sent: typeof events }> {
  runtime.reply = (_t, sid) => { for (const op of ops) runtime.hooks.onTurnOp(sid, op); return ''; };
  runtime.replyEnds = ends;
  const from = events.length;
  const { agentMessageId } = core.services.chat.send({ threadId: thread.id, text: 'summarise the report', attachments: [], images: [] });
  await vi.waitFor(() => expect(events.slice(from).some((e) => e.event === 'message.completed' && e.payload.messageId === agentMessageId)).toBe(true), { timeout: 5000 });
  await idle();
  runtime.reply = null;
  runtime.replyEnds = 'end_turn';
  return { reply: messages().find((m) => m.id === agentMessageId)!, sent: events.slice(from).filter((e) => e.payload.messageId === agentMessageId) };
}
const words = (partIndex: number, t: string, size = 5): TurnOp[] =>
  Array.from({ length: Math.ceil(t.length / size) }, (_, i) => ({ op: 'delta' as const, partIndex, partType: 'text' as const, delta: t.slice(i * size, (i + 1) * size) }));

/** the reply's text as the apps were sent it, piece by piece */
const streamed = (sent: typeof events): string => sent.flatMap((e) => (e.event === 'message.delta' && e.payload.partType === 'text' ? [String(e.payload.delta)] : [])).join('');

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-cites-'));
  core = make(root);
  await core.start();
  core.ctx.bus.on((e) => { events.push(e as { event: string; payload: Record<string, unknown> }); });
  bot = core.services.bots.create({ name: 'Sunny', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  thread = core.services.threads.chatFor(bot.id);
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const MARK = (...turns: string[]) => `\uE200cite${turns.map((t) => `\uE202${t}`).join('')}\uE201`;

describe('a reply with citation marks', () => {
  it('reaches the apps and the chat without them, however the agent cut its text', async () => {
    const said = `Delhi today: sunny, around 24°C. ${MARK('turn0forecast0')}\n\nTomorrow stays clear ${MARK('turn0search3', 'turn0news1')}.\n\n- Best time outside: 11 am to 3 pm ${MARK('turn0forecast0')}`;
    const clean = 'Delhi today: sunny, around 24°C.\n\nTomorrow stays clear.\n\n- Best time outside: 11 am to 3 pm';
    for (const size of [1, 3, 7, 40]) {
      const { reply, sent } = await turn(words(0, said, size));
      expect(text(reply)).toBe(clean);
      expect(streamed(sent)).toBe(clean);
      expect(sent.map((e) => JSON.stringify(e.payload)).join('')).not.toMatch(/[\uE200-\uE206]|turn0/);
      expect(core.services.threads.require(thread.id).lastMessagePreview).not.toMatch(/turn0|[\uE200-\uE206]/);
    }
  });

  it('keeps the reply’s follow-ups block working', async () => {
    const { reply } = await turn(words(0, `Sunny ${MARK('turn0forecast0')}.\n\n<followups>\nAnd tomorrow?\n</followups>\n`, 4));
    expect(text(reply)).toBe('Sunny.');
    expect(reply.followUps).toEqual(['And tomorrow?']);
  });
});
