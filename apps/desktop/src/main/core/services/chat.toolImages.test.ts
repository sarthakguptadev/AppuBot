/**
 * A big picture a tool returns (a screenshot the bot took) is kept as a hidden file of its chat: the message holds its
 * link (`url`), not its base64, both in the thread's file and in what the apps are sent. The same picture sent again
 * (a tool call's updates repeat its whole content) is the same file. A small one stays in the message.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Part, Thread, ToolContent } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;
let thread: Thread;

const BIG = Buffer.alloc(60_000, 7).toString('base64');
const SMALL = Buffer.alloc(300, 9).toString('base64');
const shot = (id: string, data: string, status: 'in_progress' | 'completed'): Part => ({
  type: 'tool_call', toolCallId: id, title: 'Take a screenshot', kind: 'other', status, locations: [],
  content: [{ type: 'image', mimeType: 'image/png', data }],
});
const sent: Part[] = [];

async function turn(text: string): Promise<Extract<ToolContent, { type: 'image' }>> {
  const before = runtime.prompts.length;
  core.services.chat.send({ botId: bot.id, text, attachments: [], images: [] });
  await vi.waitFor(() => expect(runtime.prompts.length).toBe(before + 1));
  await vi.waitFor(() => expect(core.services.threads.require(thread.id).status).toBe('idle'));
  const reply = core.ctx.store.threads.getMessages(thread.id).at(-1)!;
  const tool = reply.parts.find((p): p is Extract<Part, { type: 'tool_call' }> => p.type === 'tool_call')!;
  return tool.content[0] as Extract<ToolContent, { type: 'image' }>;
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-tool-images-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
  });
  await core.start();
  runtime.reply = (text, sid) => {
    const data = text.includes('small') ? SMALL : BIG;
    const id = text.includes('small') ? 'small1' : 'shot1';
    runtime.hooks.onTurnOp(sid, { op: 'part', partIndex: 1, part: shot(id, data, 'in_progress') });
    runtime.hooks.onTurnOp(sid, { op: 'part', partIndex: 1, part: shot(id, data, 'completed') });
    return 'Done.';
  };
  core.ctx.bus.on((e) => { if (e.event === 'message.part') sent.push((e.payload as { part: Part }).part); });
  bot = core.services.bots.create({ name: 'Looker', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  thread = core.services.threads.chatFor(bot.id);
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('pictures tools return', () => {
  it('are kept as one hidden file of the chat, the message keeping its link', async () => {
    const image = await turn('take a screenshot');
    expect(image.data).toBe('');
    expect(image.url).toMatch(/^\/files\//);
    const id = image.url!.slice('/files/'.length);
    const rec = core.services.files.record(id)!;
    expect(rec).toMatchObject({ threadId: thread.id, mimeType: 'image/png', hidden: true });
    expect(readFileSync(rec.storedPath).toString('base64')).toBe(BIG);
    expect(core.ctx.store.files.get().filter((f) => f.threadId === thread.id)).toHaveLength(1);
    expect(core.services.files.list({ threadId: thread.id })).toEqual([]);
  });

  it('never reach the thread file or the apps as base64', async () => {
    core.services.threads.flush(thread.id);
    expect(readFileSync(join(root, 'data', 'threads', `${thread.id}.json`), 'utf8')).not.toContain(BIG.slice(0, 2000));
    const images = sent.flatMap((p) => (p.type === 'tool_call' ? p.content.filter((c) => c.type === 'image') : []));
    expect(images.length).toBeGreaterThan(0);
    expect(images.every((c) => c.type === 'image' && c.data === '' && !!c.url)).toBe(true);
  });

  it('leaves a small picture in the message', async () => {
    const image = await turn('a small one');
    expect(image.data).toBe(SMALL);
    expect(image.url).toBeUndefined();
  });
});
