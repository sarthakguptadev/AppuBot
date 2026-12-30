/**
 * What the chat does with words that can't go: an answer to a question the computer refuses comes back to the composer,
 * a button's message never answers a question, and a chat whose history can't be had says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '@appubot/protocol';

const calls: { method: string; params: unknown }[] = [];
let answer: (method: string) => Promise<unknown> = async () => ({});

vi.mock('./gateway', async (orig) => {
  const real = await orig<typeof import('./gateway')>();
  return {
    ...real,
    activeComputer: () => 'local',
    rpc: (method: string, params: unknown) => { calls.push({ method, params }); return answer(method); },
  };
});

import { GatewayError } from './gateway';
import { resetSaid, useSaid } from './said';
import { getState, mergeConversation, setState, touchConversation } from './store';
import { answerQuestion, call, loadConversation, questionWaitingIn, sendMessage, usePendingAnswers } from './actions';

const asking = (threadId: string): Message => ({
  id: 'a1', threadId, role: 'agent', status: 'streaming', via: 'desktop', createdAt: 10, updatedAt: 10,
  parts: [{ type: 'question', questionId: 'q1', question: 'Which one?', options: ['A', 'B'] }],
} as unknown as Message);
const said = (id: string, threadId: string, at: number): Message =>
  ({ id, threadId, role: 'user', parts: [{ type: 'text', text: id }], status: 'complete', via: 'desktop', createdAt: at, updatedAt: at }) as Message;

beforeEach(() => {
  calls.length = 0;
  answer = async () => ({});
  usePendingAnswers.setState({}, true);
  setState({ convo: {}, convoLru: [] });
});
afterEach(() => { vi.useRealTimers(); });

describe('words typed while a bot waits on a question', () => {
  it('answer it, and come back to the composer when the computer refuses', async () => {
    touchConversation('t1');
    mergeConversation('t1', [asking('t1')], { newest: true, hasMore: false });
    answer = async (m) => { if (m === 'chat.answer') throw new GatewayError('denied', 'no'); return {}; };
    expect(await sendMessage('b1', 't1', 'the first')).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['chat.answer']);
    expect(usePendingAnswers.getState().q1).toBeUndefined();
  });

  it('stay answered once taken, until the computer says so (no timer reopens the card)', async () => {
    vi.useFakeTimers();
    expect(await answerQuestion('q1', 'A')).toBe(true);
    vi.advanceTimersByTime(120_000);
    expect(usePendingAnswers.getState().q1).toBe('A');
  });

  it('are never what a button sends: Explain or Try again is a message of its own', async () => {
    touchConversation('t1');
    mergeConversation('t1', [asking('t1')], { newest: true, hasMore: false });
    await sendMessage('b1', 't1', 'Explain this', [], { asMessage: true });
    expect(calls.some((c) => c.method === 'chat.answer')).toBe(false);
  });

  it('are judged by one rule, however far back the question is', () => {
    const list = [asking('t1'), said('u1', 't1', 20), said('u2', 't1', 30), said('u3', 't1', 40), said('u4', 't1', 50)];
    const c = { ids: list.map((m) => m.id), byId: Object.fromEntries(list.map((m) => [m.id, m])) };
    expect(questionWaitingIn(c)).toBe('q1');
    expect(questionWaitingIn(undefined)).toBeUndefined();
  });
});

describe('a chat whose history can\'t be had', () => {
  it('is marked failed (the chat offers Try again), and loads on the next try', async () => {
    answer = async () => { throw new GatewayError('denied', 'refused'); };
    await loadConversation('t2');
    expect(getState().convo.t2).toMatchObject({ loaded: false, loading: false, failed: true });
    answer = async () => ({ messages: [said('m1', 't2', 5)], hasMore: false });
    await loadConversation('t2');
    expect(getState().convo.t2).toMatchObject({ loaded: true, ids: ['m1'] });
    expect(getState().convo.t2?.failed).toBeFalsy();
  });
});

describe('a refusal of what the plan doesn’t have', () => {
  it('opens the plans, with no error toast', async () => {
    resetSaid();
    setState({ plans: null });
    answer = async () => { throw new GatewayError('plan_required', 'AI plans come with a paid plan.'); };
    expect(await call('providers.authenticate', { id: 'codex' })).toBeUndefined();
    expect(getState().plans).toEqual({ kind: 'auto' });
    expect(useSaid.getState().list).toEqual([]);
  });
});
