import { describe, expect, it } from 'vitest';
import { TODAY_WINDOW_MS, todayCounts, todayItems, type TodayInput } from './today';

const NOW = Date.UTC(2026, 11, 4, 9);
const H = 60 * 60_000;
type T = TodayInput['threads'][number];
const th = (id: string, o: Partial<T> = {}): T => ({ id, botId: 'b1', status: 'idle', source: 'desktop', lastMessagePreview: 'hi', updatedAt: NOW - H, createdAt: NOW - 2 * H, ...o });
const run = (o: Partial<TodayInput> = {}) => todayItems({ threads: [], routines: [], waiting: new Set(), now: NOW, ...o });

describe('todayItems', () => {
  it('sorts chats into needs you, for your info and done', () => {
    const items = run({
      threads: [th('done'), th('unread'), th('err', { status: 'error' }), th('ask', { status: 'waiting', updatedAt: NOW - 3 * TODAY_WINDOW_MS }), th('ok'), th('stuck', { goal: { objective: 'x', status: 'blocked', turns: 1, maxTurns: 20, startedAt: 1, updatedAt: 1 } })],
      waiting: new Set(['ok']),
      unread: new Set(['unread']),
    });
    expect(items.map((x) => [x.threadId, x.group, x.reason])).toEqual([
      ['err', 'needs', 'error'], ['ok', 'needs', 'approval'], ['stuck', 'needs', 'blocked'], ['ask', 'needs', 'question'],
      ['unread', 'info', 'unread'],
      ['done', 'done', 'finished'],
    ]);
    expect(todayCounts(items)).toEqual({ needs: 4, info: 1, done: 1 });
  });

  it('leaves out old, empty, working and group chats', () => {
    const items = run({ threads: [th('old', { updatedAt: NOW - TODAY_WINDOW_MS - 1 }), th('empty', { lastMessagePreview: ' ' }), th('busy', { status: 'running' }), th('room', { source: 'group' })] });
    expect(items).toEqual([]);
  });

  it('leaves out a workflow\'s own threads, which are answered on its board', () => {
    const items = run({
      threads: [th('chat', { status: 'waiting', workflow: { id: 'wf', runId: 'chat' } }), th('step', { status: 'waiting', workflow: { id: 'wf', runId: 'run_1' } })],
      waiting: new Set(['step']),
      unread: new Set(['chat']),
    });
    expect(items).toEqual([]);
  });

  it('names a chat after the routine that ran in it last', () => {
    const items = run({
      threads: [th('a', { lastActiveAt: NOW - 5 * H }), th('b', { lastActiveAt: NOW - 10 * 60_000 })],
      routines: [
        { name: 'Inbox sweep', lastRunAt: NOW - 2 * H, lastThreadId: 'a' },
        { name: 'Older', lastRunAt: NOW - 4 * H, lastThreadId: 'a' },
        { name: 'Before you wrote', lastRunAt: NOW - 3 * H, lastThreadId: 'b' },
      ],
    });
    expect(items.find((x) => x.threadId === 'a')?.routine).toBe('Inbox sweep');
    expect(items.find((x) => x.threadId === 'b')?.routine).toBeUndefined();
  });
});
