import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import type { Bot } from '@appubot/protocol';
import { MEMORY_LOAD_MAX, memoryTemplate, searchWords } from '@appubot/chat-core';
import type { McpServerStdio, PromptBlock } from '@appubot/agent-runtime';
import { createCore, type Core } from './app';
import { FakeRuntime } from './testing/fakeRuntime';
import { silentLogger } from './util';
import { MemoryIndex } from './services/memoryIndex';
import { WorkerEmbedder, type Embedder } from './services/memoryEmbedder';
import { MEMORY_MODEL_SPEC, MEMORY_MODEL_TAG } from './services/memoryModel';

/** a stand-in for the model: each word lands in one of 64 slots, so texts sharing words point the same way */
class WordsEmbedder implements Embedder {
  calls: { texts: string[]; kind: string }[] = [];
  constructor(public tag = 'words@1') {}
  async embed(texts: string[], kind: 'query' | 'passage'): Promise<Float32Array[]> {
    this.calls.push({ texts, kind });
    return texts.map((t) => {
      const v = new Float32Array(64);
      for (const w of searchWords(t)) { let h = 0; for (const c of w) h = (h * 31 + c.charCodeAt(0)) >>> 0; v[h % 64]! += 1; }
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    });
  }
  embedded(): number { return this.calls.filter((c) => c.kind === 'passage').reduce((n, c) => n + c.texts.length, 0); }
}

const MEMORY = ['# Memory - Kira', '', 'Durable facts.', '', '- [2026-02-09] Accountant is Suresh Iyer at Iyer & Co; GST is filed quarterly.', '- [2026-04-12] Allergic to peanuts.', '- [2026-06-22] Deploys happen Tuesday and Thursday only.', ''].join('\n');

describe('the memory search index', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-memidx-')); });
  afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

  it('follows MEMORY.md: embeds new facts once, re-embeds only edited lines, drops removed ones', async () => {
    const e = new WordsEmbedder();
    const idx = new MemoryIndex(e, { path: join(dir, 'a.sqlite') });
    expect(await idx.sync('kira', MEMORY)).toEqual({ embedded: 3, dropped: 0 });
    // nothing changed: no work at all
    expect(await idx.sync('kira', MEMORY)).toEqual({ embedded: 0, dropped: 0 });
    // a date or a bullet changed doesn't change the fact; a new wording does
    const edited = MEMORY.replace('- [2026-04-12] Allergic to peanuts.', '* [2026-11-30] Allergic to peanuts').replace('Tuesday and Thursday only', 'Wednesdays only');
    expect(await idx.sync('kira', edited)).toEqual({ embedded: 1, dropped: 1 });
    expect(await idx.sync('kira', edited.replace(/- \[2026-02-09\].*\n/, ''))).toEqual({ embedded: 0, dropped: 1 });
    // another bot's memory is its own
    expect(await idx.sync('other', MEMORY)).toEqual({ embedded: 3, dropped: 0 });
    idx.forget('other');
    expect(await idx.sync('other', MEMORY)).toEqual({ embedded: 3, dropped: 0 });
    idx.close();
  });

  it('keeps its vectors across restarts and embeds everything again for a new model', async () => {
    const path = join(dir, 'b.sqlite');
    const a = new MemoryIndex(new WordsEmbedder(), { path });
    await a.sync('kira', MEMORY);
    a.close();
    const same = new WordsEmbedder();
    const b = new MemoryIndex(same, { path });
    expect(await b.sync('kira', MEMORY)).toEqual({ embedded: 0, dropped: 0 });
    b.close();
    const c = new MemoryIndex(new WordsEmbedder('words@2'), { path });
    expect(await c.sync('kira', MEMORY)).toEqual({ embedded: 3, dropped: 0 });
    c.close();
  });

  it('finds the closest facts, best first, with their line in the file', async () => {
    const idx = new MemoryIndex(new WordsEmbedder(), { path: join(dir, 'c.sqlite') });
    const hits = await idx.search('kira', MEMORY, 'Who files our GST?', 2);
    expect(hits[0]!.fact).toMatchObject({ text: 'Accountant is Suresh Iyer at Iyer & Co; GST is filed quarterly.', index: 4, day: '2026-02-09', pinned: false });
    expect(hits).toHaveLength(2);
    expect(hits[0]!.score).toBeGreaterThan(hits[1]!.score);
    // a line written twice is one fact
    expect(await idx.search('kira', MEMORY + '- Allergic to peanuts.\n', 'peanuts', 8)).toHaveLength(3);
    idx.close();
  });
});

describe('the memory search worker', () => {
  it('starts on the first request, answers in order, fails what it had when it dies, and stops when idle', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'appubot-memworker-'));
    const worker = join(dir, 'worker.mjs');
    writeFileSync(worker, [
      "import { parentPort } from 'node:worker_threads';",
      "parentPort.on('message', (r) => {",
      "  if (r.texts[0] === 'die') process.exit(3);",
      "  if (r.texts[0] === 'bad') return parentPort.postMessage({ id: r.id, error: 'no good' });",
      "  parentPort.postMessage({ id: r.id, vectors: r.texts.map((t) => new Float32Array([t.length, r.kind === 'query' ? 1 : 0])) });",
      '});',
    ].join('\n'));
    const e = new WorkerEmbedder({ tag: 't', workerPath: worker, wasmPath: '', modelDir: '', idleMs: 50 });
    const [a, b] = await Promise.all([e.embed(['abc'], 'query'), e.embed(['hello', 'x'], 'passage')]);
    expect([...a[0]!]).toEqual([3, 1]);
    expect(b.map((v) => [...v])).toEqual([[5, 0], [1, 0]]);
    await expect(e.embed(['bad'], 'query')).rejects.toThrow('no good');
    await expect(e.embed(['die'], 'query')).rejects.toThrow(/stopped/);
    // a new worker for the next request
    expect([...(await e.embed(['again'], 'query'))[0]!]).toEqual([5, 1]);
    await new Promise((r) => setTimeout(r, 150));
    expect((e as unknown as { worker: unknown }).worker).toBeNull();
    expect(await e.embed([], 'query')).toEqual([]);
    e.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('pins the model it downloads', () => {
    expect(MEMORY_MODEL_SPEC.base).toMatch(/^https:\/\/huggingface\.co\/Xenova\/multilingual-e5-small\/resolve\/[0-9a-f]{40}\/$/);
    expect(MEMORY_MODEL_SPEC.files.map((f) => f.name)).toEqual(['model.onnx', 'tokenizer.json', 'tokenizer_config.json']);
    for (const f of MEMORY_MODEL_SPEC.files) expect(f.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(MEMORY_MODEL_TAG).toContain(MEMORY_MODEL_SPEC.base.split('/resolve/')[1]!.slice(0, 7));
  });
});

describe('a bot searching its memory', () => {
  const WS = WebSocket as unknown as typeof globalThis.WebSocket;
  let core: Core;
  let runtime: FakeRuntime;
  let owner: GatewayClient;
  let root: string;
  let bot: Bot;
  const embedder = new WordsEmbedder();
  const connect = (token: string, id: string): Promise<GatewayClient> => {
    const c = new GatewayClient({ baseUrl: `http://127.0.0.1:${core.gateway.port}`, token, device: { id, name: id, platform: 'cli' }, WebSocketImpl: WS, callTimeoutMs: 10_000 });
    return new Promise((resolve, reject) => {
      const off = c.onState((s, err) => { if (s === 'connected') { off(); resolve(c); } if (s === 'unauthorized') { off(); reject(new Error(err)); } });
      c.connect();
    });
  };
  const textOf = (b: PromptBlock | undefined) => (b?.type === 'text' ? b.text : '');

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'appubot-memsearch-'));
    core = createCore({
      paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
      version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
      computerBackends: () => [], helperTransport: () => null, memoryEmbedder: embedder, memoryIdleSaveMs: 300,
    });
    await core.start();
    await core.services.providers.refresh();
    owner = await connect(core.ownerToken, 'memsearch');
    owner.on('permission.requested', (p) => { void owner.call('permissions.respond', { id: p.id, optionId: 'allow' }); });
    bot = (await owner.call('bots.list'))[0]!;
  });

  afterAll(async () => {
    owner?.close();
    await core?.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  async function firstPrompt(text: string): Promise<{ threadId: string; prompt: string }> {
    const thread = await owner.call('threads.start', { botId: bot.id });
    const start = runtime.prompts.length;
    const done = new Set<string>();
    const off = owner.on('message.completed', (p) => { done.add(p.messageId); });
    const sent = await owner.call('chat.send', { threadId: thread.id, text });
    await vi.waitFor(() => expect(done.has(sent.agentMessageId)).toBe(true), { timeout: 8000 });
    off();
    const session = (await owner.call('threads.get', { id: thread.id })).thread.acpSessionId;
    return { threadId: thread.id, prompt: runtime.prompts.slice(start).filter((p) => p.sessionId === session).map((p) => p.blocks.map(textOf).join('\n')).join('\n') };
  }

  it('recall finds entries by meaning through the bridge, and the index follows edits by hand', async () => {
    await owner.call('bots.memory.set', { id: bot.id, memory: MEMORY });
    const { threadId } = await firstPrompt('hello');
    const token = (runtime.created.filter((c) => c.env?.APPUBOT_THREAD_ID === threadId).at(-1)!.mcpServers![0]! as McpServerStdio).env.APPUBOT_TOKEN!;
    const agent = await connect(token, 'agent-mem');
    const r = await agent.call('agent.memory.recall', { query: 'which days do deploys happen', limit: 1 });
    expect(r).toEqual({ how: 'search', results: [{ text: 'Deploys happen Tuesday and Thursday only.', day: '2026-06-22', pinned: false }] });
    // edited in a text editor, behind the app's back: the next search reads the file as it is
    writeFileSync(join(bot.workspace, 'MEMORY.md'), MEMORY.replace('Tuesday and Thursday only', 'on Fridays, never Mondays'));
    expect((await agent.call('agent.memory.recall', { query: 'deploys', limit: 1 })).results[0]!.text).toBe('Deploys happen on Fridays, never Mondays.');
    await expect(owner.call('agent.memory.recall', { query: 'x' })).rejects.toMatchObject({ code: 'forbidden' });
    agent.close();
  });

  it('a long memory loads by relevance: pinned, closest to the first message, newest; the file is never rewritten', async () => {
    const filler = Array.from({ length: 300 }, (_, i) => `- [2026-03-01] Filler fact number ${i} about nothing in particular at all`);
    const long = [memoryTemplate(bot.name).trimEnd(), '', '## Pinned', '', '- The user is Rohan; replies short.', '', '## Facts', '', '- [2026-01-05] Brother Karan lives in Toronto; calls on Sunday evenings.', ...filler, '- [2026-11-20] Pune launch went well.', ''].join('\n');
    expect(long.length).toBeGreaterThan(MEMORY_LOAD_MAX);
    await owner.call('bots.memory.set', { id: bot.id, memory: long });
    const { prompt } = await firstPrompt('Message Karan in Toronto this weekend');
    expect(prompt).toContain('- The user is Rohan; replies short.');
    expect(prompt).toContain('Brother Karan lives in Toronto');
    expect(prompt).toContain('Pune launch went well');
    expect(prompt).toContain('recall searches them');
    const left = Number(/(\d+) other entries are left out/.exec(prompt)?.[1]);
    expect(left).toBeGreaterThan(0);
    expect(prompt.match(/Filler fact number/g)?.length).toBe(300 - left);
    expect(readFileSync(join(bot.workspace, 'MEMORY.md'), 'utf8')).toBe(long);
  });

  it('a weekly clean-up asks the bot about facts that look alike and makes its merges itself, quietly, never touching pinned facts', async () => {
    const pinned = '- [2026-02-01] Team calls are on Google Meet.';
    const memory = [memoryTemplate(bot.name).trimEnd(), '', '## Pinned', '', pinned, '', '## Facts', '', '- [2026-03-01] Team calls happen on Google Meet.', '- [2026-10-01] Team calls happen on Google Meet now.', '- [2026-05-01] Accountant is Suresh Iyer.', '- [2026-06-01] Allergic to peanuts.', ''].join('\n');
    await owner.call('bots.memory.set', { id: bot.id, memory });
    const asked: string[] = [];
    runtime.reply = (text) => {
      if (text.includes('look alike')) { asked.push(text); return 'MERGE A: Team calls happen on Zoom\nDROP Q1'; }
      return text.includes('has gone quiet') ? 'NONE' : undefined;
    };
    const { threadId } = await firstPrompt('set up a call with the team');
    const done = new Set<string>();
    const off = owner.on('message.completed', (p) => { done.add(p.messageId); });
    const sent = await owner.call('chat.send', { threadId, text: 'on Thursday' });
    await vi.waitFor(() => expect(done.has(sent.agentMessageId)).toBe(true), { timeout: 8000 });
    off();
    await vi.waitFor(() => expect(readFileSync(join(bot.workspace, 'MEMORY.md'), 'utf8')).toContain('Team calls happen on Zoom'), { timeout: 5000 });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('A1. [2026-03-01] Team calls happen on Google Meet.\nA2. [2026-10-01] Team calls happen on Google Meet now.');
    expect(asked[0]).not.toContain('Suresh');
    expect(asked[0]).not.toContain('Team calls are on Google Meet.');
    const after = readFileSync(join(bot.workspace, 'MEMORY.md'), 'utf8');
    expect(after).toMatch(/- \[\d{4}-\d{2}-\d{2}\] Team calls happen on Zoom\n- \[2026-05-01\] Accountant/);
    expect(after).not.toContain('Team calls happen on Google Meet');
    expect(after).toContain(pinned);
    // nothing about it in the chat, and nothing waits for the user
    await new Promise((r) => setTimeout(r, 200));
    const history = (await owner.call('threads.history', { id: threadId, limit: 50 })).messages;
    expect(history.flatMap((m) => m.parts).some((p) => p.type === 'system')).toBe(false);
    expect(await owner.call('bots.memory.get', { id: bot.id })).toEqual({ memory: after, path: join(bot.workspace, 'MEMORY.md') });
  });
});
