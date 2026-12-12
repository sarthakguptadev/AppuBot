import { describe, expect, it } from 'vitest';
import type { Bot, PermissionRequest, Thread } from '@appubot/protocol';
import { botActivity, messageText, talkReply } from './shared';

const bot = (id: string) => ({ id, name: id, job: '' }) as unknown as Bot;
const thread = (id: string, botId: string, status: Thread['status']) => ({ id, botId, status, source: 'desktop', updatedAt: 1, createdAt: 1 }) as unknown as Thread;

describe('botActivity', () => {
  it('puts the bots that need you first, then those working, then the rest in their order', () => {
    const bots = [bot('a'), bot('b'), bot('c'), bot('d')];
    const threads = [thread('t1', 'b', 'running'), thread('t2', 'd', 'running'), thread('t3', 'c', 'idle')];
    const pending = [{ threadId: 't2' }] as unknown as PermissionRequest[];
    const rows = botActivity(bots, threads, pending);
    expect(rows.map((r) => [r.bot.id, r.presence])).toEqual([['d', 'needs-you'], ['b', 'working'], ['a', null], ['c', null]]);
  });
});

describe('messageText', () => {
  it('joins the text parts and leaves the rest out', () => {
    const parts = [{ type: 'text', text: 'Hello' }, { type: 'thought', text: 'hmm' }, { type: 'text', text: 'there ' }];
    expect(messageText({ parts } as never)).toBe('Hello\n\nthere');
  });
});

describe('talkReply', () => {
  const user = { id: 'u', role: 'user', status: 'complete', createdAt: 10_000, parts: [{ type: 'text', text: 'hi' }] };
  const agent = (status: string, parts: unknown[] = [], createdAt = 10_500) => ({ id: 'a', role: 'agent', status, createdAt, parts });
  const run = (messages: unknown[], thread?: { status: Thread['status']; updatedAt: number }, approval = false) =>
    talkReply({ sentAt: 10_000, messages: messages as never, thread, approval });

  it('is at work until the bot answers, then shows its words', () => {
    expect(run([user])).toEqual({ text: '', streaming: false, stuck: null, done: false });
    expect(run([user, agent('streaming', [{ type: 'text', text: 'On it' }])], { status: 'running', updatedAt: 10_500 })).toMatchObject({ text: 'On it', streaming: true, stuck: null });
    expect(run([user, agent('complete', [{ type: 'text', text: 'Done' }])], { status: 'idle', updatedAt: 10_600 })).toMatchObject({ text: 'Done', done: true, stuck: null });
  });

  it('says the bot needs you when it waits on an approval or a question', () => {
    expect(run([user, agent('streaming')], { status: 'waiting', updatedAt: 10_500 }, true).stuck).toBe('approval');
    const asking = agent('streaming', [{ type: 'question', questionId: 'q1', question: 'Which?', options: [] }]);
    expect(run([user, asking], { status: 'waiting', updatedAt: 10_500 }).stuck).toBe('question');
    expect(run([user, agent('streaming')], { status: 'waiting', updatedAt: 10_500 }).stuck).toBe('ask');
  });

  it('says a turn failed with nothing said, but not for a failure from before the message', () => {
    expect(run([user, agent('error')], { status: 'error', updatedAt: 10_600 }).stuck).toBe('failed');
    expect(run([user], { status: 'error', updatedAt: 10_600 }).stuck).toBe('failed');
    expect(run([user], { status: 'error', updatedAt: 200 }).stuck).toBeNull();
    expect(run([user, agent('error', [{ type: 'text', text: 'Partly' }])], { status: 'error', updatedAt: 10_600 }).stuck).toBeNull();
  });

  it('ends without a working row when the turn finished with nothing to say', () => {
    expect(run([user, agent('cancelled')], { status: 'idle', updatedAt: 10_600 })).toMatchObject({ text: '', done: true, stuck: null });
  });

  it('leaves an earlier answer out', () => {
    expect(run([agent('complete', [{ type: 'text', text: 'old' }], 10), user])).toMatchObject({ text: '', done: false });
  });
});
