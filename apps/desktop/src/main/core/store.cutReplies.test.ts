/** A reply being written when AppuBot stopped without ending it (a crash, a forced quit) is closed when its chat is next read. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageSchema, ThreadSchema } from '@appubot/protocol';
import { Store } from './store';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-cut-')); mkdirSync(join(dir, 'threads'), { recursive: true }); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const now = Date.now();
const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Chat', providerId: 'claude-code', cwd: '/tmp/a', createdAt: now, updatedAt: now });
const msg = (id: string, over: Record<string, unknown> = {}) => MessageSchema.parse({ id, threadId: 'thr_a', role: 'agent', parts: [{ type: 'text', text: 'Half a' }], status: 'streaming', createdAt: now - 5000, updatedAt: now - 5000, ...over });

it('is closed with what it had, in the chat and in its file', () => {
  writeFileSync(join(dir, 'threads.json'), JSON.stringify([thread]));
  writeFileSync(join(dir, 'threads', 'thr_a.json'), JSON.stringify({ thread, messages: [msg('m1', { status: 'complete' }), msg('m2')] }));
  const store = new Store(dir);
  expect(store.threads.getMessages('thr_a').map((m) => [m.id, m.status, m.stopReason])).toEqual([['m1', 'complete', undefined], ['m2', 'cancelled', 'restarted']]);
  expect(store.threads.getMessages('thr_a')[1]!.parts).toEqual([{ type: 'text', text: 'Half a' }]);
  store.threads.flush();
  const written = JSON.parse(readFileSync(join(dir, 'threads', 'thr_a.json'), 'utf8')) as { messages: { status: string }[] };
  expect(written.messages.map((m) => m.status)).toEqual(['complete', 'cancelled']);
});

it('one being written now is left alone, also when its chat is read from disk again', () => {
  const store = new Store(dir);
  store.threads.put(thread);
  store.threads.setMessages('thr_a', [msg('m1', { createdAt: Date.now() + 10, updatedAt: Date.now() + 10 })]);
  store.threads.flush();
  store.threads.evict(new Set());
  expect(store.threads.getMessages('thr_a')[0]!.status).toBe('streaming');
});
