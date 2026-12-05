import { describe, expect, it } from 'vitest';
import type { Message, PermissionRequest } from '@appubot/protocol';
import type { TodayItem } from '@appubot/chat-core';
import { LONG_TASK_MS, feedItems, feedKind, lastAsked, lastReply, openQuestion } from './todayFeed';

const NOW = 1_800_000_000_000;
const item = (threadId: string, group: TodayItem['group'], reason: TodayItem['reason'], at: number, extra: Partial<TodayItem> = {}): TodayItem => ({ threadId, botId: 'b', group, reason, at, ...extra });
const thread = (id: string, extra: { source?: 'desktop' | 'routine'; updatedAt?: number; lastActiveAt?: number } = {}) => ({ id, source: extra.source ?? 'desktop', updatedAt: extra.updatedAt ?? NOW, lastActiveAt: extra.lastActiveAt });
const msg = (id: string, role: Message['role'], status: Message['status'], parts: Message['parts'], extra: Partial<Message> = {}): Message =>
  ({ id, threadId: 't', role, status, via: 'desktop', parts, createdAt: NOW, updatedAt: NOW, ...extra }) as Message;

describe('the Today feed', () => {
  it('groups items as Needs you, Replies, For your info, Done', () => {
    const items = [
      item('done', 'done', 'finished', NOW - 1000),
      item('routine', 'done', 'finished', NOW - 3000, { routine: 'Morning brief' }),
      item('reply', 'info', 'unread', NOW - 2000),
      item('ask', 'needs', 'question', NOW - 5000),
      item('long', 'done', 'finished', NOW - 4000),
    ];
    const threads = [thread('done', { lastActiveAt: NOW - 1000 - 30_000, updatedAt: NOW - 1000 }), thread('long', { lastActiveAt: NOW - 4000 - LONG_TASK_MS, updatedAt: NOW - 4000 })];
    expect(feedItems(items, threads, {}).map((x) => [x.threadId, x.feed])).toEqual([
      ['ask', 'needs'], ['reply', 'replies'], ['routine', 'info'], ['long', 'info'], ['done', 'done'],
    ]);
  });

  it('a routine thread is worth a look though no routine names it', () => {
    expect(feedItems([item('r', 'done', 'finished', NOW)], [thread('r', { source: 'routine' })], {})[0]!.feed).toBe('info');
  });

  it('marked done folds an item into Done until something newer happens in its chat', () => {
    const items = [item('a', 'needs', 'question', NOW - 100), item('b', 'info', 'unread', NOW)];
    const done = { a: NOW - 50, b: NOW - 50 };
    expect(feedItems(items, [], done).map((x) => [x.threadId, x.feed])).toEqual([['b', 'replies'], ['a', 'done']]);
  });
});

describe('what a card shows', () => {
  const question = msg('q', 'agent', 'streaming', [{ type: 'question', questionId: 'q1', question: 'Aisle or window?', options: ['Aisle', 'Window'] }]);
  const vault = msg('v', 'agent', 'streaming', [{ type: 'question', questionId: 'q2', question: 'Sign in', options: [], form: { kind: 'vault', fields: [], vault: { kind: 'login', saved: [] } } } as Message['parts'][number]]);
  const req = { id: 'p1', threadId: 't', botId: 'b', title: 'Run', kind: 'execute', content: [], options: [], createdAt: NOW } as unknown as PermissionRequest;

  it('a question waiting, unless answered here already', () => {
    expect(openQuestion([question], {})?.questionId).toBe('q1');
    expect(openQuestion([question], { q1: 'Aisle' })).toBeUndefined();
    expect(openQuestion([{ ...question, status: 'complete' }], {})).toBeUndefined();
  });

  it('an approval, a question, a sign-in, a failure or the reply', () => {
    expect(feedKind(item('t', 'needs', 'approval', NOW), [], [req], {}, '').kind).toBe('approval');
    expect(feedKind(item('t', 'needs', 'question', NOW), [question], [], {}, '').kind).toBe('question');
    expect(feedKind(item('t', 'needs', 'question', NOW), [vault], [], {}, '').kind).toBe('signin');
    const failed = feedKind(item('t', 'needs', 'error', NOW), [msg('u', 'user', 'complete', [{ type: 'text', text: 'Do the invoices' }]), msg('a', 'agent', 'error', [], { error: 'Overloaded' })], [], {}, '');
    expect(failed).toMatchObject({ kind: 'failed', asked: 'Do the invoices' });
    expect(feedKind(item('t', 'info', 'unread', NOW), [], [], {}, 'Preview')).toEqual({ kind: 'reply', text: 'Preview' });
  });

  it('the reply in full, and the message Try again sends', () => {
    const messages = [msg('u', 'user', 'complete', [{ type: 'text', text: 'first' }]), msg('a', 'agent', 'complete', [{ type: 'text', text: 'One' }, { type: 'text', text: 'Two' }])];
    expect(lastReply(messages, 'preview')).toBe('One\n\nTwo');
    expect(lastAsked(messages)).toBe('first');
  });
});
