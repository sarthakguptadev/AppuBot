/**
 * Dev-only: the account's Usage Credits for the mock, with the cloud brain on (`&brain=<state>`): the plan's month (with
 * what a free week left, which isn't shown; or Free's one credit) and what used it. `&credits=low|empty|new|bought|off` for the other states.
 */
import type { CreditEntry, Credits, CreditsHistory } from '@appubot/protocol';
import { mockBrainState } from './mockBrain';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const asked = (): string | null => new URLSearchParams(location.search).get('credits');

export function mockCredits(now = Date.now()): Credits | null {
  const plan = mockBrainState();
  const s = asked();
  if (!plan || s === 'off') return null;
  const level = s === 'low' ? 'low' as const : s === 'empty' ? 'empty' as const : 'ok' as const;
  if (plan !== 'pro') {
    const left = s === 'empty' ? 0 : s === 'low' ? 0.14 : s === 'new' ? 1 : 0.62;
    return { left, level, month: null, bought: 0, restricted: [{ left, total: 1, kinds: ['computer'] }] };
  }
  const left = s === 'empty' ? 0 : s === 'low' ? 41.27 : s === 'new' ? 500 : s === 'bought' ? 0 : 312.48;
  const bought = s === 'bought' ? 860 : 0;
  return { left: left + bought, level, month: { left, total: 500, endsAt: now + 23 * DAY, next: 500 }, bought, restricted: [{ left: 0.01, total: 1, kinds: ['computer'] }] };
}

export function mockCreditsHistory(cursor?: string, now = Date.now()): CreditsHistory {
  const start: CreditEntry = mockBrainState() === 'pro' ? { id: 'c0', type: 'month', credits: 500, at: now - 7 * DAY } : { id: 'c0', type: 'free', credits: 1, at: now - 3 * DAY };
  if (asked() === 'new') return { entries: [] };
  const free = mockBrainState() !== 'pro';
  const use = (i: number): CreditEntry => (i % 3 === 1 && !free
    ? { id: `c${i}`, type: 'use', kind: 'claude', credits: -(1.1 + (i * 7) % 9), at: now - i * 190 * MIN, botId: 'bot_cloud_ada', botName: 'Ada', model: 'claude-sonnet-5' }
    : { id: `c${i}`, type: 'use', kind: 'computer', credits: free ? -0.19 : -(0.4 + (i * 5) % 7), at: now - i * 190 * MIN - 42 * MIN, until: now - i * 190 * MIN, botId: 'bot_cloud_scout', botName: 'Scout', computer: i % 2 && !free ? { cpu: 4, memory: 16 } : { cpu: 2, memory: 4 } });
  if (free) return { entries: [use(1), use(2), start] };
  return cursor ? { entries: [6, 7, 8, 9].map(use).concat(start) } : { entries: [1, 2, 3, 4, 5].map(use), next: 'older' };
}
