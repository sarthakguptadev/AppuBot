/**
 * A reply streaming in is saved now and then (`streamingDebounceMs`), not on every delta's half-second debounce: each
 * save writes the whole thread file on the main thread. A regular change still saves on the short debounce, and moves a
 * streaming save forward; the turn's end (`flushThread`) writes at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreadSchema, type Message } from '@appubot/protocol';
import { ThreadStore } from './store';

let dir: string;
beforeEach(() => { vi.useFakeTimers(); dir = mkdtempSync(join(tmpdir(), 'appubot-store-streaming-')); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

const now = Date.now();
const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Chat', providerId: 'claude-code', cwd: '/tmp/a', createdAt: now, updatedAt: now });
const msg = (text: string) => ({ id: 'm1', threadId: 'thr_a', role: 'agent', parts: [{ type: 'text', text }], status: 'streaming', createdAt: now, updatedAt: now }) as unknown as Message;

function setup(): { store: ThreadStore; file: string; saved: () => string | null } {
  writeFileSync(join(dir, 'threads.json'), JSON.stringify([thread]));
  const store = new ThreadStore(dir, undefined, { debounceMs: 500, streamingDebounceMs: 3000 });
  const file = join(dir, 'threads', 'thr_a.json');
  const saved = () => (existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as { messages: Message[] }).messages.map((m) => (m.parts[0] as { text: string }).text).join() : null);
  return { store, file, saved };
}

describe('saving a thread while a reply streams', () => {
  it('waits the streaming debounce, however many deltas come', () => {
    const { store, saved } = setup();
    const messages = [msg('a')];
    store.setMessages('thr_a', messages);
    vi.advanceTimersByTime(600);
    expect(saved()).toBe('a');
    for (let i = 0; i < 20; i++) {
      (messages[0]!.parts[0] as { text: string }).text += 'b';
      store.scheduleSave('thr_a', { streaming: true });
      vi.advanceTimersByTime(100);
    }
    // 2 s of deltas: not written yet
    expect(saved()).toBe('a');
    vi.advanceTimersByTime(1100);
    expect(saved()).toBe(`a${'b'.repeat(20)}`);
  });

  it('lets a regular change move a streaming save forward, and the turn’s end write at once', () => {
    const { store, saved } = setup();
    const messages = [msg('a')];
    store.setMessages('thr_a', messages);
    vi.advanceTimersByTime(600);
    (messages[0]!.parts[0] as { text: string }).text = 'ab';
    store.scheduleSave('thr_a', { streaming: true });
    store.scheduleSave('thr_a');
    vi.advanceTimersByTime(600);
    expect(saved()).toBe('ab');
    (messages[0]!.parts[0] as { text: string }).text = 'abc';
    store.scheduleSave('thr_a', { streaming: true });
    store.flushThread('thr_a');
    expect(saved()).toBe('abc');
    // nothing left pending
    vi.advanceTimersByTime(5000);
    expect(saved()).toBe('abc');
  });
});
