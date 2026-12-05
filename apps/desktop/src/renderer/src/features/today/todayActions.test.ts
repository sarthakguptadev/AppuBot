// The Today page acts through the chat's own calls, so the computer needs nothing new for it.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PermissionRequest } from '@appubot/protocol';

const calls: unknown[][] = [];
vi.mock('../../lib/actions', () => ({
  answerQuestion: (...a: unknown[]) => { calls.push(['answerQuestion', ...a]); return Promise.resolve(true); },
  sendMessage: (...a: unknown[]) => { calls.push(['sendMessage', ...a]); return Promise.resolve(true); },
  openThread: (...a: unknown[]) => { calls.push(['openThread', ...a]); return Promise.resolve(); },
}));
vi.mock('../../lib/optimistic', () => ({ optimisticCall: (...a: unknown[]) => { calls.push(['optimisticCall', ...a.slice(0, 3)]); return Promise.resolve(); } }));
vi.mock('../../lib/store', () => ({ ui: { markRead: (id: string) => calls.push(['markRead', id]) } }));
vi.mock('../../lib/i18n', () => ({ t: (k: string) => k }));

const { answer, approvalOption, done, open, reply, respond, retry } = await import('./todayActions');
const { useTodayDone } = await import('./todayFeed');

const req = {
  id: 'p1', threadId: 't1', botId: 'b1',
  options: [{ optionId: 'always', name: 'Always', kind: 'allow_always' }, { optionId: 'once', name: 'Once', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
} as unknown as PermissionRequest;

describe('acting on Today', () => {
  beforeEach(() => { calls.length = 0; useTodayDone.setState({}, true); });

  it('answers a question with chat.answer, trimmed, and never an empty one', () => {
    expect(answer('q1', '  Window ')).toBe(true);
    expect(answer('q1', '   ')).toBe(false);
    expect(calls).toEqual([['answerQuestion', 'q1', 'Window']]);
  });

  it('allows once or rejects as the approval bar does', () => {
    expect(approvalOption(req, 'allow')?.optionId).toBe('once');
    expect(approvalOption(req, 'reject')?.optionId).toBe('no');
    respond(req, 'allow');
    respond(req, 'reject');
    expect(calls).toEqual([
      ['optimisticCall', 'permissions.respond', { id: 'p1', optionId: 'once' }, [{ kind: 'remove', coll: 'pendingPermissions', id: 'p1' }]],
      ['optimisticCall', 'permissions.respond', { id: 'p1', optionId: 'no' }, [{ kind: 'remove', coll: 'pendingPermissions', id: 'p1' }]],
    ]);
  });

  it('falls back to any allow when there is no allow once', () => {
    const only = { ...req, options: [{ optionId: 'a', name: 'Allow', kind: 'allow_always' }] } as unknown as PermissionRequest;
    expect(approvalOption(only, 'allow')?.optionId).toBe('a');
    expect(respond(only, 'reject')).toBe(false);
  });

  it('replies in the chat, reading the reply, and tries a failed message again', () => {
    reply('b1', 't1', ' Book Alila ');
    retry('b1', 't2', 'Do the invoices');
    expect(retry('b1', 't2', undefined)).toBe(false);
    expect(calls).toEqual([['markRead', 't1'], ['sendMessage', 'b1', 't1', 'Book Alila'], ['sendMessage', 'b1', 't2', 'Do the invoices']]);
  });

  it('marks done (and read) as of now, and opens the chat', () => {
    done('t1', 1234);
    open('t1');
    expect(useTodayDone.getState()).toEqual({ t1: 1234 });
    expect(calls).toEqual([['markRead', 't1'], ['openThread', 't1']]);
  });
});
