import { describe, expect, it } from 'vitest';
import type { CreditEntry, Credits } from '@appubot/protocol';
import { shortDate } from './cloud';
import { creditEntryText, creditMeters, creditsChange, creditsLeftOf, creditsNumber, creditsOutText, creditsRenewal, creditsSpent } from './usageCredits';

const NOW = Date.parse('2026-12-22T12:00:00Z');
const ENDS = Date.parse('2027-01-14T12:00:00Z');
const on = shortDate(ENDS, NOW);
const pro = (o: Partial<Credits> = {}): Credits => ({ left: 312.48, level: 'ok', month: { left: 312.48, total: 500, endsAt: ENDS, next: 500 }, bought: 0, restricted: [], ...o });
const free = (left: number): Credits => ({ left, level: left ? 'ok' : 'empty', month: null, bought: 0, restricted: [{ left, total: 1, kinds: ['computer'] }] });

describe('credits as numbers', () => {
  it('to two decimals, never rounded up, so that one short reply shows', () => {
    expect([1000, 499.97, 312.999, 10, 9.99, 0.62, 0.29, 0.009, 0].map((n) => creditsNumber(n, 'en'))).toEqual(['1,000', '499.97', '312.99', '10', '9.99', '0.62', '0.29', '0', '0']);
  });
  it('a change has its sign, and two decimals', () => {
    expect([500, -1.42, -12.5, 0].map((n) => creditsChange(n, 'en'))).toEqual(['+500', '-1.42', '-12.5', '0']);
  });
});

describe('the balance', () => {
  it('a plan’s month: what is left of it and when it renews', () => {
    const [m] = creditMeters(pro());
    expect(m).toMatchObject({ id: 'month', tone: 'ok' });
    expect(Math.round(m!.percent)).toBe(62);
    expect(creditsLeftOf(m!)).toBe('312.48 of 500 left');
    expect(creditsRenewal(pro(), NOW)).toBe(`Renews ${on}`);
    expect(creditsRenewal(pro({ month: { left: 1, total: 500, endsAt: ENDS, next: null } }), NOW)).toBe(`Ends ${on}`);
  });
  it('Free’s one credit is a computer’s, and never renews', () => {
    expect(creditMeters(free(0.62))[0]).toMatchObject({ id: 'computer', total: 1, tone: 'ok' });
    expect(creditsLeftOf(creditMeters(free(0.62))[0]!)).toBe('0.62 of 1 left');
    expect(creditsRenewal(free(1), NOW)).toBeUndefined();
  });
  it('a paid plan has no meter for what is left of its free credit, only for ones added for computers', () => {
    const kinds = ['computer'];
    expect(creditMeters(pro({ restricted: [{ left: 0.97, total: 1, kinds }] })).map((m) => m.id)).toEqual(['month']);
    expect(creditMeters(pro({ restricted: [{ left: 0.97, total: 1, kinds }, { left: 5, total: 5, kinds, endsAt: ENDS }] })).map((m) => [m.id, m.total])).toEqual([['month', 500], ['computer', 5]]);
  });
  it('credits good for AppuBot AI only have their own meter, and none beside a month', () => {
    const ai = { left: 8.2, total: 13, kinds: ['deepseek'], endsAt: ENDS };
    const week = free(1);
    expect(creditMeters({ ...week, left: 9.2, restricted: [ai, ...week.restricted] }).map((m) => [m.id, creditsLeftOf(m)])).toEqual([['ai', '8.2 of 13 left'], ['computer', '1 of 1 left']]);
    expect(creditMeters(pro({ restricted: [ai] })).map((m) => m.id)).toEqual(['month']);
  });
  it('low and empty colour the meter; bought credits keep an empty month from reading as out', () => {
    expect(creditMeters(pro({ level: 'low' }))[0]!.tone).toBe('low');
    expect(creditMeters(free(0))[0]).toMatchObject({ tone: 'out', percent: 0 });
    expect(creditMeters(pro({ left: 900, bought: 900, month: { left: 0, total: 500, endsAt: ENDS, next: 500 } }))[0]).toMatchObject({ tone: 'ok', percent: 0 });
  });
  it('out: a plan says when more come, Free doesn’t', () => {
    expect(creditsOutText(pro({ left: 0, level: 'empty' }), NOW)).toEqual({ title: 'You’re out of credits', detail: `More on ${on}` });
    expect(creditsOutText(free(0), NOW)).toEqual({ title: 'You’re out of credits' });
  });
  it('used up only once there were some: a new account’s come with its free week', () => {
    expect([pro({ left: 0, level: 'empty' }), free(0)].map(creditsSpent)).toEqual([true, true]);
    expect([pro(), pro({ level: 'low' }), free(1), { ...free(0), restricted: [] }, null].map(creditsSpent)).toEqual([false, false, false, false, false]);
  });
});

describe('a line of the history', () => {
  const e = (o: Partial<CreditEntry>): CreditEntry => ({ id: 'e1', type: 'use', credits: -1.42, at: NOW, ...o });
  it('a bot’s computer: its size and how long it ran', () => {
    expect(creditEntryText(e({ kind: 'computer', botName: 'Scout', until: NOW + 42 * 60_000 + 9_000, computer: { cpu: 4, memory: 8 } }))).toEqual({ title: 'Cloud computer', bot: 'Scout', detail: '8 GB / 4 vCPU · 42m' });
  });
  it('a reply on Claude names the model; a newer kind is other use', () => {
    expect(creditEntryText(e({ kind: 'claude', botName: 'Ada', model: 'claude-sonnet-5' })).title).toMatch(/^Claude .*Sonnet/);
    expect(creditEntryText(e({ kind: 'claude' })).title).toBe('Claude');
    expect(creditEntryText(e({ kind: 'search' })).title).toBe('Other');
  });
  it('what moved the balance without use', () => {
    expect((['month', 'free', 'bought', 'added', 'removed', 'ended'] as const).map((type) => creditEntryText(e({ type })).title)).toEqual(['Monthly credits', 'Free credit', 'Bought credits', 'Added by support', 'Removed by support', 'Unused credits']);
  });
});
