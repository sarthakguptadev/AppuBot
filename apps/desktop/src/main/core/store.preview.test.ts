/** A chat's line saved by an earlier version as words no person wrote: its last message that reads as one is shown instead. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageSchema, ThreadSchema } from '@appubot/protocol';
import { Store } from './store';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'appubot-store-preview-')); mkdirSync(join(dir, 'threads'), { recursive: true }); });
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const now = Date.now();
let n = 0;
const msg = (text: string, over: Record<string, unknown> = {}) => MessageSchema.parse({ id: `m${++n}`, threadId: 'x', role: 'agent', parts: [{ type: 'text', text }], status: 'complete', createdAt: now, updatedAt: now, ...over });
const opened = (saved: string, messages: unknown[]): string => {
  const thread = ThreadSchema.parse({ id: 'thr_a', botId: 'bot_a', title: 'Chat', providerId: 'claude-code', cwd: '/tmp/a', lastMessagePreview: saved, createdAt: now, updatedAt: now });
  writeFileSync(join(dir, 'threads.json'), JSON.stringify([thread]));
  writeFileSync(join(dir, 'threads', 'thr_a.json'), JSON.stringify({ thread, messages }));
  return new Store(dir).threads.get('thr_a')!.lastMessagePreview;
};
const cut = msg('', { parts: [{ type: 'system', text: 'Session closed' }], status: 'error', error: 'Session closed' });
const routine = msg('Check the bank', { role: 'user', via: 'routine' });

it('an answer cut off by a quit, in any language, and a NO_REPLY give way to the message before', () => {
  for (const saved of ['Error: Session closed', '错误：Session closed', 'Erreur : Session closed', 'NO_REPLY'])
    expect(opened(saved, [msg('The rent is paid.'), msg('NO_REPLY'), routine, cut]), saved).toBe('The rent is paid.');
});

it('a chat with nothing else has no line, and a real last message stays as it is', () => {
  expect(opened('Error: Session closed', [routine, cut])).toBe('');
  expect(opened('Error: Out of credits', [msg('The rent is paid.')])).toBe('Error: Out of credits');
});
