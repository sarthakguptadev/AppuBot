import { describe, expect, it } from 'vitest';
import type { Message } from '@appubot/protocol';
import { openQuestions } from './StepAsks';

const q = (questionId: string, o: object = {}) => ({ type: 'question' as const, questionId, question: 'Include weekends?', options: ['Yes', 'No'], ...o });
const msg = (id: string, role: 'user' | 'agent', parts: object[]) => ({ id, threadId: 'th', role, parts, status: 'streaming', via: 'desktop', createdAt: 0, updatedAt: 0 }) as unknown as Message;

describe('what a step waits on the person for', () => {
  it('is the newest reply\'s questions not yet answered, filled in or turned down', () => {
    const list = [msg('m1', 'agent', [q('old')]), msg('m2', 'user', []), msg('m3', 'agent', [{ type: 'text', text: 'One thing' }, q('open'), q('done', { answer: 'Yes' }), q('form', { values: {} }), q('no', { declined: true })])];
    expect(openQuestions(list).map((p) => p.questionId)).toEqual(['open']);
  });
  it('is nothing before the bot has replied', () => {
    expect(openQuestions([])).toEqual([]);
    expect(openQuestions([msg('m1', 'user', [])])).toEqual([]);
  });
});
