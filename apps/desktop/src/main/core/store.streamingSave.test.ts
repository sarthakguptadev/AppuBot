/**
 * A reply streaming in is saved every few seconds, not on every short debounce: each save writes the whole thread file
 * on the main process. Any other change is still saved within the short debounce, and a flush writes at once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreadSchema } from '@appubot/protocol';
import { ThreadStore } from './store';

let dir: string;
let store: ThreadStore;
let writes: ReturnType<typeof vi.fn>;
const now = Date.now();
const thread = ThreadSchema.parse({ id: 'thr_s', botId: 'bot_s', title: 'Stream', providerId: 'codex', cwd: '/tmp/s', createdAt: now, updatedAt: now });

beforeEach(() => {
  vi.useFakeTimers();
  dir = mkdtempSync(join(tmpdir(), 'appubot-store-stream-'));
  store = new ThreadStore(dir, undefined, { debounceMs: 500, streamingSaveMs: 2000 });
  store.put(thread);
  store.flushThread(thread.id);
  const own = store as unknown as { writeThread: (id: string) => void };
  writes = vi.fn(own.writeThread.bind(store));
  own.writeThread = writes;
});

afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** text coming in every 50 ms for `ms` */
function stream(ms: number): void {
  for (let t = 0; t < ms; t += 50) {
    store.scheduleSave(thread.id, { streaming: true });
    vi.advanceTimersByTime(50);
  }
}

describe('saving a thread while a reply streams', () => {
  it('writes the file at most once per streaming interval, however much text comes', () => {
    stream(4000);
    expect(writes.mock.calls.length).toBeLessThanOrEqual(2);
    expect(writes.mock.calls.length).toBeGreaterThanOrEqual(1);
  });

  it('still saves any other change within the short debounce', () => {
    stream(300);
    expect(writes).not.toHaveBeenCalled();
    store.scheduleSave(thread.id);
    vi.advanceTimersByTime(500);
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it('keeps a short save as it is when streaming text follows it', () => {
    store.scheduleSave(thread.id);
    stream(500);
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it('writes at once on a flush (the turn ended), with nothing left pending', () => {
    stream(300);
    store.flushThread(thread.id);
    expect(writes).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(writes).toHaveBeenCalledTimes(1);
  });
});
