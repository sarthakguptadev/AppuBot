import { describe, expect, it } from 'vitest';
import type { PermissionRequest } from '@appubot/protocol';
import { approvalsOf } from './ViewerApproval';

const ask = (id: string, botId: string, createdAt: number, resolvedAt?: number) => ({ id, botId, threadId: 't', createdAt, options: [], content: [], ...(resolvedAt ? { resolvedAt } : {}) }) as unknown as PermissionRequest;

describe('what a bot asks while its screen is open', () => {
  it('is that bot’s own, still waiting, oldest first', () => {
    const pending = [ask('c', 'one', 3), ask('x', 'two', 1), ask('a', 'one', 1), ask('done', 'one', 0, 5)];
    expect(approvalsOf(pending, 'one').map((p) => p.id)).toEqual(['a', 'c']);
    expect(pending.map((p) => p.id)).toEqual(['c', 'x', 'a', 'done']);
  });

  it('is nothing for a screen that is no bot’s', () => {
    expect(approvalsOf([ask('a', 'one', 1)], undefined)).toEqual([]);
  });
});
