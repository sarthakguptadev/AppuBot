import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreadSchema } from '@appubot/protocol';
import { Store } from './store';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-memory-')); mkdirSync(join(dir, 'threads'), { recursive: true }); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const now = Date.now();
const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Chat', providerId: 'claude-code', cwd: '/tmp/a', createdAt: now, updatedAt: now, lastMessagePreview: 'Booked for 8 pm.' });
const msg = (id: string, at: number, role: 'user' | 'agent', parts: unknown[], over: Record<string, unknown> = {}) => ({ id, threadId: 'thr_a', role, parts, status: 'complete', createdAt: at, updatedAt: at, ...over });
const SAVED = { type: 'system', text: 'Saved 2 facts to memory', level: 'info', memory: { changeId: 'mch_1' } };
const TIDY = { type: 'system', text: "Appu has 1 suggestion to tidy its memory: they're in its Memory tab", level: 'info' };
const write = (messages: unknown[]) => {
  writeFileSync(join(dir, 'threads.json'), JSON.stringify([thread]));
  writeFileSync(join(dir, 'threads', 'thr_a.json'), JSON.stringify({ thread, messages }));
};

describe('memory lines older versions left in chats', () => {
  it('come out of the chat when it is read, and out of its file', () => {
    write([
      msg('m1', now - 4000, 'user', [{ type: 'text', text: 'Book a table for two' }]),
      msg('m2', now - 3000, 'agent', [{ type: 'text', text: 'Booked for 8 pm.' }]),
      msg('m3', now - 2000, 'agent', [SAVED], { via: 'system' }),
      msg('m4', now - 1000, 'agent', [TIDY], { via: 'system' }),
      msg('m5', now - 500, 'agent', [{ type: 'system', text: 'AppuBot updated to 2026.1201.1', level: 'info' }], { via: 'system' }),
    ]);
    const store = new Store(dir);
    expect(store.threads.getMessages('thr_a').map((m) => m.id)).toEqual(['m1', 'm2', 'm5']);
    store.threads.flush();
    const written = JSON.parse(readFileSync(join(dir, 'threads', 'thr_a.json'), 'utf8')) as { messages: { id: string }[] };
    expect(written.messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm5']);
  });

  it('come out of a message that had other parts too, keeping them', () => {
    write([msg('m1', now, 'agent', [{ type: 'text', text: 'Done.' }, SAVED])]);
    const store = new Store(dir);
    expect(store.threads.getMessages('thr_a')[0]!.parts).toEqual([{ type: 'text', text: 'Done.' }]);
  });
});
