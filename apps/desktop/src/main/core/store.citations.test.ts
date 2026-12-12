import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ThreadSchema } from '@appubot/protocol';
import { Store } from './store';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-cites-')); mkdirSync(join(dir, 'threads'), { recursive: true }); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const MARK = 'citeturn0forecast0';
const now = Date.now();
const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Weather', providerId: 'codex', cwd: '/tmp/a', createdAt: now, updatedAt: now, lastMessagePreview: `Sunny, 24°C. ${MARK}` });
const msg = (id: string, at: number, role: 'user' | 'agent', parts: unknown[]) => ({ id, threadId: 'thr_a', role, parts, status: 'complete', createdAt: at, updatedAt: at });

describe('citation marks a saved chat kept', () => {
  beforeEach(() => {
    writeFileSync(join(dir, 'threads.json'), JSON.stringify([thread]));
    writeFileSync(join(dir, 'threads', 'thr_a.json'), JSON.stringify({ thread, messages: [
      msg('m1', now - 2000, 'user', [{ type: 'text', text: 'Weather in Delhi?' }]),
      msg('m2', now - 1000, 'agent', [{ type: 'text', text: `Sunny, 24°C. ${MARK}\n\nHazy tomorrow ${MARK}.` }, { type: 'thought', text: `Checking ${MARK}` }]),
    ] }));
  });

  it('come out of the bot’s words when the chat is read, and out of its file', () => {
    const store = new Store(dir);
    const [user, reply] = store.threads.getMessages('thr_a');
    expect(user!.parts).toEqual([{ type: 'text', text: 'Weather in Delhi?' }]);
    expect(reply!.parts).toEqual([{ type: 'text', text: 'Sunny, 24°C.\n\nHazy tomorrow.' }, { type: 'thought', text: 'Checking' }]);
    store.threads.flush();
    expect(readFileSync(join(dir, 'threads', 'thr_a.json'), 'utf8')).not.toMatch(/[\uE200-\uE206]/);
  });

  it('come out of the chat’s saved preview', () => {
    expect(new Store(dir).threads.get('thr_a')!.lastMessagePreview).toBe('Sunny, 24°C.');
  });
});
