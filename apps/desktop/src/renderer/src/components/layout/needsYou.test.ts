import { describe, expect, it } from 'vitest';
import type { PermissionRequest } from '@appubot/protocol';
import { needOf, waitingAsk } from './needsYou';

const ask = (id: string, threadId: string, title: string, resolvedAt?: number) => ({ id, botId: 'bot', threadId, title, kind: 'other', content: [], options: [], createdAt: 1, ...(resolvedAt ? { resolvedAt } : {}) }) as PermissionRequest;

describe('a row that needs you', () => {
  it('finds the chat\'s request still waiting', () => {
    const pending = [ask('a', 'other', 'Delete files'), ask('b', 'appu', 'Send the email', 5), ask('c', 'appu', 'Pay $12')];
    expect(waitingAsk(pending, 'appu')?.id).toBe('c');
    expect(waitingAsk(pending, 'ledger')).toBeUndefined();
  });

  it('asks for a review with the step it waits on', () => {
    expect(needOf({ title: ' Send the email to Anna ' }, { lastMessagePreview: 'Drafted it' })).toEqual({ kind: 'review', line: 'Send the email to Anna' });
    expect(needOf({ title: 'Run `npm run build`' }, undefined).line).toBe('Run npm run build');
  });

  it('asks for an answer with its question, or says it needs you', () => {
    expect(needOf(undefined, { lastMessagePreview: 'Which **logo** do you like?' })).toEqual({ kind: 'answer', line: 'Which logo do you like?' });
    expect(needOf(undefined, undefined)).toEqual({ kind: 'answer', line: 'Needs you…' });
  });
});
