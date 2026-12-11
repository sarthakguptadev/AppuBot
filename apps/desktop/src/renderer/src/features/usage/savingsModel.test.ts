import { describe, expect, it } from 'vitest';
import type { UsageSummary } from '@appubot/protocol';
import { countedDays, planPrice, savingsOf } from './savingsModel';

const totals = (o: Partial<UsageSummary['totals']> = {}) => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, costUsd: 0, cacheSavingsUsd: 0, unpricedTokens: 0, requests: 0, ...o });
const day = (n: number) => new Date(2026, 10, 10 + n).getTime();
const ymd = (ts: number) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** 30 days from 10 Nov, each agent spending the same every day */
function summary(costs: Record<string, number>, o: Partial<UsageSummary> = {}): UsageSummary {
  const n = 30;
  const series = Array.from({ length: n }, (_, i) => ({ start: day(i), tokens: 1, costUsd: Object.values(costs).reduce((a, b) => a + b, 0) / n }));
  return {
    range: '30d', scope: 'all', from: day(0), to: day(n - 1) + 3_600_000, totals: totals(), byBots: { tokens: 0, costUsd: 0 }, bucket: 'day', series,
    models: [], sources: [], pricesAsOf: '2026-12-01', since: day(-100),
    agents: Object.entries(costs).map(([id, costUsd]) => ({ ...totals({ costUsd }), id, name: id })),
    agentSeries: Object.entries(costs).map(([id, c]) => ({ id, tokens: series.map(() => 1), costUsd: series.map(() => c / n) })),
    days: series.map((b) => ({ date: ymd(b.start), tokens: 1, costUsd: b.costUsd, cacheRead: 0 })),
    ...o,
  };
}

describe('savings', () => {
  it('compares API prices with the default plans over the days counted', () => {
    const s = savingsOf(summary({ 'claude-code': 100, codex: 37.58, grok: 75, opencode: 40 }), {})!;
    expect(s.days).toBe(30);
    expect(s.agents.map((a) => [a.key, a.tier?.id])).toEqual([['codex', 'plus'], ['claude-code', 'pro'], ['grok', 'supergrok']]);
    expect(s.planUsd).toBeCloseTo(70);
    expect(s.apiUsd).toBeCloseTo(212.58);
    expect(s.saved).toBeCloseTo(142.58);
    expect(s.perDay).toBeCloseTo(142.58 / 30);
    expect(s.perYear).toBeCloseTo((142.58 / 30) * 365);
    expect(s.valuePerDollar).toBeCloseTo(212.58 / 70);
    expect(s.paidOff).toEqual({ at: day(9), day: 10 });
  });

  it('counts a profile as its agent', () => {
    const s = savingsOf(summary({ 'claude-code': 60, 'claude-code@work': 40 }), {})!;
    expect(s.agents).toHaveLength(1);
    expect(s.apiUsd).toBeCloseTo(100);
  });

  it('leaves an agent on an API key out of every total', () => {
    const s = savingsOf(summary({ 'claude-code': 100, grok: 75 }), { grok: 'api' })!;
    expect(s.agents.map((a) => a.key)).toEqual(['claude-code', 'grok']);
    expect(s.counted.map((a) => a.key)).toEqual(['claude-code']);
    expect(s.apiUsd).toBeCloseTo(100);
    expect(s.planUsd).toBeCloseTo(20);
  });

  it('uses the picked plan, and the default for an unknown pick', () => {
    expect(savingsOf(summary({ 'claude-code': 100 }), { 'claude-code': 'max200' })!.saved).toBeCloseTo(-100);
    expect(savingsOf(summary({ 'claude-code': 100 }), { 'claude-code': 'gone' })!.planUsd).toBeCloseTo(20);
  });

  it('is not paid off while the API cost stays under the plans', () => {
    const s = savingsOf(summary({ gemini: 10 }), {})!;
    expect(s.saved).toBeCloseTo(10 - 19.99);
    expect(s.paidOff).toBeUndefined();
  });

  it('is null with no subscription agent spending', () => {
    expect(savingsOf(summary({ opencode: 40 }), {})).toBeNull();
    expect(savingsOf(summary({ codex: 0 }), {})).toBeNull();
  });

  it('counts a year as 12 months, and its saving as the yearly pace', () => {
    const data = summary({ codex: 1000 }, { range: '1y', from: day(-335), since: day(-400) });
    const s = savingsOf(data, {})!;
    expect(s.days).toBe(365);
    expect(s.planUsd).toBeCloseTo(240);
    expect(s.perYear).toBeCloseTo(s.saved);
  });
});

describe('days counted', () => {
  it('starts where the history starts, or at the first day with a cost if earlier', () => {
    const data = summary({ codex: 30 });
    expect(countedDays({ ...data, since: day(20) })).toBe(30);
    expect(countedDays({ ...data, since: day(20), days: data.days!.slice(25) })).toBe(10);
    expect(countedDays({ ...data, since: day(29), days: [] })).toBe(1);
  });
});

it('prices plans in whole dollars or with cents', () => {
  expect(planPrice(20)).toBe('$20');
  expect(planPrice(19.99)).toBe('$19.99');
});
