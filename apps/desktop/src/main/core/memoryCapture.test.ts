import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import type { Bot, Message } from '@appubot/protocol';
import { aboutTemplate, memoryTemplate } from '@appubot/chat-core';
import { createCore, type Core } from './app';
import { FakeRuntime } from './testing/fakeRuntime';
import { silentLogger } from './util';

const WS = WebSocket as unknown as typeof globalThis.WebSocket;
let core: Core;
let runtime: FakeRuntime;
let owner: GatewayClient;
let root: string;
let bot: Bot;

const connect = (token: string, id: string): Promise<GatewayClient> => {
  const c = new GatewayClient({ baseUrl: `http://127.0.0.1:${core.gateway.port}`, token, device: { id, name: id, platform: 'cli' }, WebSocketImpl: WS, callTimeoutMs: 10_000 });
  return new Promise((resolve, reject) => {
    const off = c.onState((s, err) => { if (s === 'connected') { off(); resolve(c); } if (s === 'unauthorized') { off(); reject(new Error(err)); } });
    c.connect();
  });
};
const memory = () => readFileSync(join(bot.workspace, 'MEMORY.md'), 'utf8');
const quiet = (text: string) => text.includes('has gone quiet');
const captures = () => runtime.prompts.filter((p) => p.blocks[0]?.type === 'text' && quiet(p.blocks[0].text));

async function send(threadId: string, text: string): Promise<void> {
  const done = new Set<string>();
  const off = owner.on('message.completed', (p) => { done.add(p.messageId); });
  const sent = await owner.call('chat.send', { threadId, text });
  await vi.waitFor(() => expect(done.has(sent.agentMessageId)).toBe(true), { timeout: 8000 });
  off();
}
const history = async (threadId: string): Promise<Message[]> => (await owner.call('threads.history', { id: threadId, limit: 50 })).messages;
/** what the memory's history keeps (one file per change) */
const kept = (): { threadId: string; before: string; after: string }[] => readdirSync(join(root, 'data', 'memory-backups', bot.id))
  .filter((f) => f.startsWith('mch')).map((f) => JSON.parse(readFileSync(join(root, 'data', 'memory-backups', bot.id, f), 'utf8')) as { threadId: string; before: string; after: string });

const MEMORY = [memoryTemplate('x').trimEnd(), '- [2026-01-02] Is vegetarian; no eggs.', '- [2026-01-03] Lives in Pune.', '- [2026-01-04] Uses Zoho Books.', ''].join('\n');

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-capture-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: () => [], helperTransport: () => null, memoryIdleSaveMs: 300,
  });
  await core.start();
  await core.services.providers.refresh();
  owner = await connect(core.ownerToken, 'capture');
  owner.on('permission.requested', (p) => { void owner.call('permissions.respond', { id: p.id, optionId: 'allow' }); });
  bot = (await owner.call('bots.list'))[0]!;
});

afterAll(async () => {
  owner?.close();
  await core?.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a bot saving to its memory on its own', () => {
  it('asks a thread that went quiet, once it answered two messages, and changes what it says is out of date, quietly', async () => {
    await owner.call('bots.memory.set', { id: bot.id, memory: MEMORY });
    const prompts: string[] = [];
    runtime.reply = (text) => {
      if (!quiet(text)) return undefined;
      prompts.push(text);
      return 'REPLACE 1 Eats eggs now; still no meat\nDROP 3\nPIN Allergic to peanuts\nADD Moved to Bengaluru in November';
    };
    const thread = await owner.call('threads.start', { botId: bot.id });
    await send(thread.id, 'I eat eggs now, and we moved to Bengaluru');
    // one message answered: not yet
    await new Promise((r) => setTimeout(r, 700));
    expect(captures()).toHaveLength(0);
    await send(thread.id, 'Also I stopped using Zoho; peanuts make me ill');
    await vi.waitFor(() => expect(memory()).toContain('Moved to Bengaluru in November'), { timeout: 5000 });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('Everything saved so far:\n1. [2026-01-02] Is vegetarian; no eggs.\n2. [2026-01-03] Lives in Pune.\n3. [2026-01-04] Uses Zoho Books.');
    expect(memory()).not.toMatch(/vegetarian|Zoho/);
    expect(memory()).toMatch(/## Pinned\n\n- \[\d{4}-\d{2}-\d{2}\] Allergic to peanuts\n/);
    // nothing about it in the chat, no line and no Undo; the memory's history keeps what it was
    await new Promise((r) => setTimeout(r, 200));
    expect((await history(thread.id)).flatMap((m) => m.parts).some((p) => p.type === 'system')).toBe(false);
    expect(kept().find((c) => c.threadId === thread.id)).toMatchObject({ before: MEMORY, after: memory() });
    // asked once for those two messages: quiet again, it isn't asked again
    await new Promise((r) => setTimeout(r, 700));
    expect(captures()).toHaveLength(1);
  });

  it('keeps About you for every bot: edited in Settings, carried first in a new thread, added to by a capture', async () => {
    const about = () => readFileSync(join(root, 'bots', 'ABOUT-YOU.md'), 'utf8');
    expect(await owner.call('user.about.get', {})).toEqual({ about: aboutTemplate(), path: join(root, 'bots', 'ABOUT-YOU.md') });
    await owner.call('user.about.set', { about: `${aboutTemplate()}- Name is Rohan; lives in Pune` });
    expect(about()).toBe(`${aboutTemplate()}- Name is Rohan; lives in Pune\n`);
    const prompts: string[] = [];
    runtime.reply = (text) => {
      if (!quiet(text)) return undefined;
      prompts.push(text);
      return 'ABOUT Has a daughter, Meera, who is 7\nABOUT Name is Rohan; lives in Pune';
    };
    const thread = await owner.call('threads.start', { botId: bot.id });
    await send(thread.id, 'Book a table for me and Meera, she turns 7 on Sunday');
    // the first prompt of a fresh thread opens with About you, before the memory
    const first = runtime.prompts.filter((p) => !quiet(p.blocks[0]?.type === 'text' ? p.blocks[0].text : '')).at(-1)!.blocks.map((b) => (b.type === 'text' ? b.text : '')).join('\n');
    expect(first.indexOf('<about-you>')).toBeGreaterThanOrEqual(0);
    expect(first.indexOf('Name is Rohan; lives in Pune')).toBeLessThan(first.indexOf('<memory>'));
    await send(thread.id, 'thanks');
    await vi.waitFor(() => expect(about()).toContain('Has a daughter, Meera, who is 7'), { timeout: 5000 });
    expect(prompts[0]).toContain('ABOUT <fact>');
    expect(prompts[0]).toContain('<about-you>');
    expect(about().match(/Name is Rohan/g)).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 200));
    expect((await history(thread.id)).flatMap((m) => m.parts).some((p) => p.type === 'system')).toBe(false);
  });

  it('saves nothing and says nothing when the bot has nothing to change', async () => {
    runtime.reply = (text) => (quiet(text) ? 'NONE' : undefined);
    const thread = await owner.call('threads.start', { botId: bot.id });
    const before = memory();
    await send(thread.id, 'what time is it');
    await send(thread.id, 'thanks');
    await vi.waitFor(() => expect(captures()).toHaveLength(2), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 200));
    expect(memory()).toBe(before);
    expect((await history(thread.id)).flatMap((m) => m.parts).some((p) => p.type === 'system')).toBe(false);
  });
});
