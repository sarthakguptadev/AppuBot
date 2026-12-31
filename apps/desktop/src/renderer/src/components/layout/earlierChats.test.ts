import { describe, expect, it } from 'vitest';
import type { Bot, Thread } from '@appubot/protocol';
import { earlierChats } from './QuickSwitcher';

const bot = (id: string, mainThreadId?: string) => ({ id, name: id, mainThreadId }) as Bot;
const chat = (id: string, botId: string, at: number, o: Partial<Thread> = {}) => ({ id, botId, title: id, source: 'desktop', status: 'idle', createdAt: at, updatedAt: at, lastActiveAt: at, ...o }) as Thread;

describe('the earlier chats Search lists', () => {
  it('are every chat but the ones the bots open on, the latest first', () => {
    const threads = [
      chat('main', 'ada', 1), chat('old', 'ada', 2), chat('telegram', 'ada', 3, { source: 'channel' }), chat('run', 'ada', 6, { source: 'routine' }),
      chat('was', 'ben', 4), chat('now', 'ben', 5),
      chat('room', 'ada', 7, { source: 'group', groupId: 'g' }), chat('step', 'ada', 8, { workflow: { id: 'w', runId: 'r' } }),
    ];
    // ada keeps a chat of her own; ben, from an older computer, opens on the one last written in
    expect(earlierChats([bot('ada', 'main'), bot('ben')], threads).map((t) => t.id)).toEqual(['run', 'was', 'telegram', 'old']);
  });
});
