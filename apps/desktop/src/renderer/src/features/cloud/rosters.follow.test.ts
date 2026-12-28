/**
 * A list followed while its computer isn't on screen behaves as that computer's own does on screen: what a working
 * bot's picture shows it doing, the replies that came while it wasn't followed, its notices and failed replies (each
 * opening on that computer), and its approvals kept as it leaves the screen.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bot, Snapshot, Thread } from '@appubot/protocol';

const doc = { visibilityState: 'visible', hasFocus: () => true, documentElement: {}, addEventListener() {}, removeEventListener() {} };
(globalThis as { document?: unknown }).document = doc;
(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };
vi.mock('../../lib/native', () => ({ native: () => ({ version: 'test' }) }));

const { followRoster, keepRoster, stopFollowing, useAwayMoods, useRosters } = await import('./rosters');
const { getState, setState } = await import('../../lib/store');

const bot = (id: string): Bot => ({ id, name: id } as Bot);
const thread = (id: string, extra: Partial<Thread> = {}): Thread => ({ id, botId: 'ada', commands: [], status: 'idle', updatedAt: 1, lastMessagePreview: '', ...extra } as Thread);
const hello = (threads: Thread[]) => ({ bots: [bot('ada')], threads, groups: [], pendingPermissions: [] } as unknown as Snapshot);
const K = 'cloud';
const mood = (threadId = 't1') => useAwayMoods.getState().moods[K]?.[threadId];

beforeEach(() => {
  useRosters.setState({ lists: {} });
  useAwayMoods.setState({ moods: {} });
  setState({ toasts: [], unread: {} });
});

describe('a working bot\'s picture on a followed list', () => {
  it('follows its reply\'s parts as the store does on screen: listening, thinking, a tool, typing, then nothing', () => {
    followRoster(K, 'hello', hello([thread('t1', { status: 'running' })]));
    followRoster(K, 'message.created', { id: 'u1', threadId: 't1', role: 'user', status: 'complete', parts: [{ type: 'text', text: 'hi' }] });
    expect(mood()).toBe('listening');
    followRoster(K, 'message.created', { id: 'm1', threadId: 't1', role: 'agent', status: 'streaming', parts: [] });
    expect(mood()).toBe('listening');
    followRoster(K, 'message.delta', { threadId: 't1', messageId: 'm1', partIndex: 0, partType: 'thought', delta: 'hmm', rev: 1 });
    expect(mood()).toBe('thinking');
    followRoster(K, 'message.part', { threadId: 't1', messageId: 'm1', partIndex: 1, part: { type: 'tool_call', toolCallId: 'c', title: 'Read', kind: 'read', status: 'in_progress' }, rev: 2 });
    expect(mood()).toBe('tool');
    // a text said along the way isn't the reply
    followRoster(K, 'message.part', { threadId: 't1', messageId: 'm1', partIndex: 2, part: { type: 'text', text: 'On it', said: true }, rev: 3 });
    expect(mood()).toBe('tool');
    followRoster(K, 'message.delta', { threadId: 't1', messageId: 'm1', partIndex: 3, partType: 'text', delta: ' ', rev: 4 });
    expect(mood()).toBe('tool');
    followRoster(K, 'message.delta', { threadId: 't1', messageId: 'm1', partIndex: 3, partType: 'text', delta: 'Here', rev: 5 });
    expect(mood()).toBe('typing');
    followRoster(K, 'message.completed', { threadId: 't1', messageId: 'm1', status: 'complete' });
    expect(mood()).toBeUndefined();
  });

  it('forgets it when the chat stops, the list says hello again, or stops following', () => {
    followRoster(K, 'hello', hello([thread('t1', { status: 'running' })]));
    followRoster(K, 'message.delta', { threadId: 't1', messageId: 'm1', partIndex: 0, partType: 'text', delta: 'Hi', rev: 1 });
    expect(mood()).toBe('typing');
    followRoster(K, 'thread.updated', thread('t1', { status: 'idle' }));
    expect(mood()).toBeUndefined();
    followRoster(K, 'message.delta', { threadId: 't1', messageId: 'm2', partIndex: 0, partType: 'text', delta: 'Hi', rev: 1 });
    stopFollowing(K);
    expect(mood()).toBeUndefined();
  });
});

describe('replies on a followed list', () => {
  it('a reply that came while it wasn\'t followed is unread on its next hello; one already seen, still going or a Telegram chat\'s isn\'t', () => {
    followRoster(K, 'hello', hello([thread('t1', { lastMessagePreview: 'Old', updatedAt: 1 }), thread('t2', { lastMessagePreview: 'Same', updatedAt: 1 }), thread('t3', { lastMessagePreview: 'a', updatedAt: 1 }), thread('t4', { source: 'channel', lastMessagePreview: 'a', updatedAt: 1 })]));
    stopFollowing(K);
    followRoster(K, 'hello', hello([
      thread('t1', { lastMessagePreview: 'The report is ready', updatedAt: 5 }),
      thread('t2', { lastMessagePreview: 'Same', updatedAt: 5 }),
      thread('t3', { lastMessagePreview: 'b', updatedAt: 5, status: 'running' }),
      thread('t4', { source: 'channel', lastMessagePreview: 'b', updatedAt: 5 }),
    ]));
    expect(Object.keys(getState().unread)).toEqual(['t1']);
  });

  it('never against a copy read from disk: the person may have read those elsewhere since', () => {
    keepRoster(K, { bots: [bot('ada')], threads: [thread('t1', { lastMessagePreview: 'Old' })] }, false, { copy: true });
    followRoster(K, 'hello', hello([thread('t1', { lastMessagePreview: 'New', updatedAt: 9 })]));
    expect(getState().unread).toEqual({});
  });

  it('a failed reply and a notice about a chat show as on screen, opening on that computer', () => {
    followRoster(K, 'hello', hello([thread('t1')]));
    followRoster(K, 'message.completed', { threadId: 't1', messageId: 'm1', status: 'error', error: 'The agent stopped' });
    followRoster(K, 'notification', { id: 'n1', title: 'Ada needs you', body: 'Approve?', threadId: 't1', level: 'warning', kind: 'approval', ts: 1 });
    followRoster(K, 'notification', { id: 'n2', title: 'Paired', body: '', level: 'info', ts: 1 });
    expect(getState().toasts.map((x) => [x.title.length > 0, x.threadId, x.computer])).toEqual([[true, 't1', K], [true, 't1', K]]);
    expect(getState().unread.t1).toBe('m1');
  });

  it('a failed reply is said once: its toast becomes the computer’s own notice of it', () => {
    followRoster(K, 'hello', hello([thread('t1')]));
    followRoster(K, 'message.completed', { threadId: 't1', messageId: 'm1', status: 'error', error: 'It stopped' });
    followRoster(K, 'notification', { id: 'n1', title: 'Ada', body: 'It stopped', threadId: 't1', level: 'error', ts: 1 });
    expect(getState().toasts.map((x) => [x.title, x.threadId, x.computer])).toEqual([['Ada', 't1', K]]);
  });

  it('keeps the approvals the store held as its computer leaves the screen', () => {
    keepRoster(K, { bots: [bot('ada')], threads: [thread('t1')], pendingPermissions: [{ id: 'p1', threadId: 't1' }] });
    expect(useRosters.getState().lists[K]!.asks).toEqual([{ id: 'p1', threadId: 't1' }]);
  });
});
