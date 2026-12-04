import { describe, expect, it } from 'vitest';
import type { Bot, PermissionRequest, Thread } from '@appubot/protocol';
import { botActivity, messageText } from './shared';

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
