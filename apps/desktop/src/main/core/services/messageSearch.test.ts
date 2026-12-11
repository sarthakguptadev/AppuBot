/**
 * Search across every chat: chats already on disk go into the index in the background (archived messages too), new
 * messages a moment after they are written, and a deleted chat's leave with it. A query's words match words or their
 * starts, and each hit carries a line of the message with the words marked.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Message } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { ftsQuery, parseSnippet } from './messageSearch';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

const msg = (threadId: string, n: number, text: string, role: Message['role'] = 'agent'): Message => ({
  id: `msg_${threadId}_${n}`, threadId, role, parts: [{ type: 'text', text }], status: 'complete', via: 'desktop', createdAt: 1_000_000 + n, updatedAt: 1_000_000 + n,
});

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-message-search-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('search across every chat', () => {
  it('indexes the chats already there, archived messages included', async () => {
    const t = core.services.threads.create({ botId: bot.id, title: 'Long chat' });
    const messages = Array.from({ length: 700 }, (_, n) => msg(t.id, n, n === 3 ? 'The Zürich lease renewal is due in March' : `filler line ${n}`));
    core.ctx.store.threads.setMessages(t.id, messages);
    core.ctx.store.threads.flushThread(t.id);
    expect(core.ctx.store.threads.archiveRefs(t.id).length).toBeGreaterThan(0);
    expect(core.ctx.store.threads.readAllMessages(t.id)).toHaveLength(700);

    await core.services.search.indexAll();
    const r = core.services.search.search('zurich LEASE ren');
    expect(r.indexing).toBe(false);
    expect(r.hits).toHaveLength(1);
    const hit = r.hits[0]!;
    expect(hit).toMatchObject({ threadId: t.id, botId: bot.id, messageId: `msg_${t.id}_3`, role: 'agent' });
    expect(hit.ranges.map((x) => hit.snippet.slice(x.start, x.end))).toEqual(['Zürich', 'lease', 'renewal']);
    expect(core.services.search.search('lease', { botId: 'bot_other' }).hits).toEqual([]);
  });

  it('adds new messages as they are written, and drops a deleted chat', async () => {
    const t = core.services.threads.create({ botId: bot.id, title: 'Fresh' });
    runtime.reply = () => 'Your quarterly invoice from Hetzner is ready';
    let done = false;
    const off = core.ctx.bus.on((e) => { if (e.event === 'message.completed') done = true; });
    core.services.chat.send({ botId: bot.id, threadId: t.id, text: 'any bills this week?' });
    await until(() => done);
    off();
    const hits = core.services.search.search('hetzner invoices').hits;
    expect(hits).toEqual([]);
    const found = core.services.search.search('hetzner invoice').hits;
    expect(found.map((h) => h.threadId)).toEqual([t.id]);
    expect(core.services.search.search('bills').hits.map((h) => h.role)).toEqual(['user']);

    await core.services.threads.delete(t.id);
    expect(core.services.search.search('hetzner').hits).toEqual([]);
  });

  it('finds words inside text written without spaces (Chinese, Japanese, Thai), and Latin words next to it', async () => {
    const t = core.services.threads.create({ botId: bot.id, title: 'Unspaced' });
    const texts = ['我明天要去北京开会', '明日は東京で会議があります', 'พรุ่งนี้ฉันจะไปกรุงเทพ', '用Docker部署服务', '京北方向', 'サーバーを再起動', 'か\u3099っこうへ行く'];
    core.ctx.store.threads.setMessages(t.id, texts.map((text, n) => msg(t.id, n, text)));
    core.ctx.store.threads.flushThread(t.id);
    await core.services.search.indexAll();
    const found = (q: string) => core.services.search.search(q).hits.map((h) => ({
      n: Number(h.messageId.split('_').pop()), marked: h.ranges.map((r) => h.snippet.slice(r.start, r.end)), snippet: h.snippet,
    }));
    // the word in the middle, and only where its characters are in that order (not 京北)
    expect(found('北京')).toEqual([{ n: 0, marked: ['北京'], snippet: texts[0] }]);
    expect(found('東京')).toEqual([{ n: 1, marked: ['東京'], snippet: texts[1] }]);
    expect(found('กรุงเทพ').map((h) => h.n)).toEqual([2]);
    expect(found('docker')).toEqual([{ n: 3, marked: ['Docker'], snippet: texts[3] }]);
    expect(found('docker部署').map((h) => h.n)).toEqual([3]);
    expect(found('北京 开会').map((h) => h.n)).toEqual([0]);
    expect(found('上海')).toEqual([]);
    expect(found('サーバー')).toEqual([{ n: 5, marked: ['サーバー'], snippet: texts[5] }]);
    // a letter and its mark written apart are the letter with it
    expect(found('がっこう').map((h) => h.n)).toEqual([6]);
  });

  it('builds the query from words and reads the marks back', () => {
    expect(ftsQuery('  "tax" AND (return)  ')).toBe('"tax"* "AND"* "return"*');
    expect(ftsQuery(' -- ')).toBeNull();
    expect(parseSnippet('…the \u0001lease\u0002\n  is \u0001due\u0002')).toEqual({ snippet: '…the lease is due', ranges: [{ start: 5, end: 10 }, { start: 14, end: 17 }] });
  });
});
