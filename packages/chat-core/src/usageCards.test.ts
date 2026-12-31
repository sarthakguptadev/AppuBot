import { describe, expect, it } from 'vitest';
import type { BrainStatus, Credits, ProviderLimits } from '@appubot/protocol';
import { shortDate } from './cloud';
import { brainCards, creditCards, limitCards } from './usageCards';

const NOW = new Date(2026, 11, 23, 10).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MB = 1024 * 1024;
const RENEWS = NOW + 22 * DAY;
const renews = shortDate(RENEWS, NOW);

const pro = (left: number, level: Credits['level'] = 'ok', over: Partial<Credits> = {}): Credits => ({ left, level, month: { left, total: 500, endsAt: RENEWS, next: 500 }, bought: 0, restricted: [], ...over });
const free = (left: number, level: Credits['level'] = 'ok'): Credits => ({ left, level, month: null, bought: 0, restricted: [{ left, total: 1, kinds: ['computer'] }] });
const status = (storageMb: number, endsIn: number | null): BrainStatus => ({
  enabled: true, plan: endsIn === null ? 'pro' : 'free',
  caps: { messagesPerDay: null, aiMessagesPerDay: null, historyDays: 7, brainStorageBytes: 20 * MB, storageBytes: 200 * MB, versions: 1, uploadMaxBytes: 10 * MB, computer: { cpu: 2, memory: 4096 }, computerMsLeft: null, cloudEndsAt: endsIn === null ? null : NOW + endsIn, channels: true },
  usage: { messagesToday: 0, aiMessagesToday: 0, storageBytes: storageMb * MB, brainStorageBytes: 0, computerMsUsed: 0 },
  home: null,
});

describe('the credits’ cards', () => {
  it('say what is left and when it renews, and fill with what is used', () => {
    expect(creditCards(pro(312.48), 'own', NOW)).toEqual([{ id: 'credits:month:0', title: 'Usage Credits', line: `312.48 of 500 left · Renews ${renews}`, used: 38, tone: 'ok' }]);
  });

  it('say what to do once low or used up, by who can do it', () => {
    expect(creditCards(pro(41, 'low'), 'own', NOW)[0]).toMatchObject({ tone: 'low', used: 92, note: 'Running low. Choose a bigger plan for more credits.', plans: true });
    expect(creditCards(pro(0, 'empty'), 'own', NOW)[0]).toMatchObject({ tone: 'out', used: 100, note: 'You’ve used this month’s credits. Choose a bigger plan to keep going.', plans: true });
    const top = creditCards(pro(0, 'empty'), 'top', NOW)[0]!;
    expect(top.note).toBe(`You’ve used this month’s credits. More come on ${renews}.`);
    expect(top.plans).toBeUndefined();
    expect(creditCards(pro(41, 'low'), 'top', NOW)[0]!.note).toBeUndefined();
    const member = creditCards(pro(0, 'empty'), 'member', NOW)[0]!;
    expect(member.note).toBe('Ask the plan’s owner for a bigger plan to get more credits.');
    expect(member.plans).toBeUndefined();
  });

  it('never read full while something is left, nor empty once some is used', () => {
    expect(creditCards(pro(0.4, 'low'), 'own', NOW)[0]!.used).toBe(99);
    expect(creditCards(pro(499.5), 'own', NOW)[0]!.used).toBe(1);
    expect(creditCards(pro(500), 'own', NOW)[0]!.used).toBe(0);
  });

  it('show the ones bought as an amount, which keep a used-up month from asking for anything', () => {
    const [month, bought] = creditCards(pro(0, 'ok', { left: 860, bought: 860 }), 'own', NOW);
    expect(month).toMatchObject({ used: 100, tone: 'ok' });
    expect(month!.note).toBeUndefined();
    expect(bought).toEqual({ id: 'credits:bought', title: 'Bought credits', line: '860 left', tone: 'ok' });
  });

  it('leave out what a paid account has left of its free credit, and keep the ones support added for computers', () => {
    const paid = (...restricted: Credits['restricted']) => creditCards(pro(496, 'ok', { restricted }), 'own', NOW).map((c) => [c.title, c.line]);
    const month = ['Usage Credits', `496 of 500 left · Renews ${renews}`];
    expect(paid({ left: 0.97, total: 1, kinds: ['computer'] })).toEqual([month]);
    expect(paid({ left: 0.97, total: 1, kinds: ['computer'] }, { left: 20, total: 25, kinds: ['computer'] }, { left: 1, total: 1, kinds: ['computer'], endsAt: RENEWS })).toEqual([month, ['Added by support', '20 of 25 left'], ['Added by support', '1 of 1 left']]);
  });

  it('show Free’s one credit', () => {
    expect(creditCards(free(0.62), 'own', NOW)).toEqual([{ id: 'credits:computer:0', title: 'Free credit', line: '0.62 of 1 left', used: 38, tone: 'ok' }]);
    expect(creditCards(free(0, 'empty'), 'own', NOW)[0]).toMatchObject({ used: 100, note: 'You’ve used your free credit. Choose a plan to keep going.', plans: true });
  });
});

describe('the cloud’s cards', () => {
  it('count the free week in days, and storage in use', () => {
    expect(brainCards(status(46, 4.6 * DAY), 'own', NOW).map((c) => [c.title, c.line, c.used, c.note])).toEqual([['Free week', '5 days left', 34, undefined], ['Storage', '46 MB of 200 MB', 23, undefined]]);
  });

  it('ask for a plan as the week ends, and for room as storage fills', () => {
    const [week, storage] = brainCards(status(200, DAY), 'own', NOW);
    expect(week).toMatchObject({ line: '1 day left', tone: 'low', note: 'Choose a plan to keep your bots running.', plans: true });
    expect(storage).toMatchObject({ used: 100, tone: 'out', note: 'Your storage is full. Delete files or choose a bigger plan.', plans: true });
    expect(brainCards(status(170, null), 'top', NOW)).toEqual([expect.objectContaining({ tone: 'low', note: 'Delete files to make room.' })]);
  });
});

describe('an AI plan’s cards', () => {
  const claude = (over: Partial<ProviderLimits> = {}): ProviderLimits => ({
    providerId: 'claude-code', plan: 'Max', status: 'ok', source: 'claude', updatedAt: NOW,
    windows: [
      { id: '5h', label: '5-hour', minutes: 300, usedPercent: 100, resetsAt: NOW + 3 * HOUR, scope: { kind: 'all' } },
      { id: 'week', label: 'Week', minutes: 10_080, usedPercent: 19, resetsAt: NOW + 3 * DAY, scope: { kind: 'all' } },
    ],
    ...over,
  });

  it('are one for each window, with when it starts over', () => {
    const [five, week] = limitCards(claude(), 'Claude Code', NOW);
    expect(five).toMatchObject({ title: 'Claude Code · 5-hour', line: 'Back in 3h', used: 100, tone: 'out', note: 'You’ve used this limit. Pick another model to keep going.' });
    expect(week).toMatchObject({ title: 'Claude Code · Week', used: 19, tone: 'ok' });
    expect(week!.note).toBeUndefined();
  });

  it('say when a window runs out at the rate it is used, before it starts over', () => {
    const week = { id: 'week', label: 'Week', minutes: 10_080, usedPercent: 80, resetsAt: NOW + 3.5 * DAY, scope: { kind: 'all' as const } };
    expect(limitCards(claude({ windows: [week] }), 'Claude Code', NOW)[0]!.line).toMatch(/ · Runs out in ~/);
  });

  it('are all used up once a workspace’s spending cap is reached', () => {
    const cards = limitCards(claude({ spendLimitReached: true }), 'Codex', NOW);
    expect(cards.map((c) => [c.line, c.used, c.tone])).toEqual([['Limit reached', 100, 'out'], ['Limit reached', 100, 'out']]);
  });

  it('add what is spent past the limits, which then ask for nothing', () => {
    const cards = limitCards(claude({ extra: { enabled: true, usedUsd: 12.4, limitUsd: 50 } }), 'Claude Code', NOW);
    expect(cards[0]).toMatchObject({ used: 100, tone: 'extra' });
    expect(cards[0]!.note).toBeUndefined();
    expect(cards[2]).toEqual({ id: 'claude-code:extra', title: 'Claude Code · Extra usage', line: '$12.40 of $50 this month', tone: 'ok' });
  });
});
