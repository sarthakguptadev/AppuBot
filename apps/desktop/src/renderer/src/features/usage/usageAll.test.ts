import { describe, expect, it } from 'vitest';
import type { UsageSummary } from '@appubot/protocol';
import { addUpUsage } from './usageAll';

const totals = (tokens: number, costUsd: number) => ({ input: 0, output: 0, cacheRead: tokens, cacheWrite: 0, tokens, costUsd, cacheSavingsUsd: costUsd, requests: 1, unpricedTokens: 0 });
const summary = (o: Partial<UsageSummary> = {}): UsageSummary => ({
  range: '7d', scope: 'bots', from: 1000, to: 5000, bucket: 'day',
  totals: totals(300, 3), byBots: { tokens: 300, costUsd: 3 },
  series: [{ start: 1000, tokens: 100, costUsd: 1 }, { start: 2000, tokens: 200, costUsd: 2 }],
  models: [{ model: 'claude-opus-5-5', name: 'Claude Opus 5.5', priced: true, ...totals(300, 3) }],
  agents: [{ id: 'claude-code', name: 'Claude Code', ...totals(300, 3) }],
  agentSeries: [{ id: 'claude-code', tokens: [100, 200], costUsd: [1, 2] }],
  bots: [{ dir: 'appu', tokens: 300, costUsd: 3, series: [100, 200] }],
  chats: [{ threadId: 'th_mac', tokens: 300, costUsd: 3, last: 4000 }],
  sources: [{ id: 'claude-code', name: 'Claude Code' }],
  pricesAsOf: '2026-10-28',
  ...o,
});

describe('all computers’ usage', () => {
  it('is the one answer as it is, and nothing without one', () => {
    const one = summary();
    expect(addUpUsage([one])).toBe(one);
    expect(addUpUsage([])).toBeNull();
  });

  it('adds up totals, days, agents, models, bots and chats, the same ones as one row', () => {
    const cloud = summary({
      from: 900, to: 6000,
      series: [{ start: 900, tokens: 10, costUsd: 0.1 }, { start: 1900, tokens: 20, costUsd: 0.2 }],
      totals: totals(30, 0.3), byBots: { tokens: 30, costUsd: 0.3 },
      models: [{ model: 'gpt-5.5', name: 'GPT-5.5', priced: true, ...totals(30, 0.3) }],
      agents: [{ id: 'claude-code', name: 'Claude Code', ...totals(10, 0.1) }, { id: 'codex', name: 'Codex', ...totals(20, 0.2) }],
      agentSeries: [{ id: 'claude-code', tokens: [0, 10], costUsd: [0, 0.1] }, { id: 'codex', tokens: [10, 10], costUsd: [0.1, 0.1] }],
      bots: [{ dir: 'appu', tokens: 30, costUsd: 0.3, series: [10, 20] }],
      chats: [{ threadId: 'th_cloud', tokens: 30, costUsd: 5, last: 5500 }],
      sources: [{ id: 'codex', name: 'Codex' }],
      pricesAsOf: '2026-11-02',
    });
    const all = addUpUsage([summary(), cloud])!;
    expect(all.totals.tokens).toBe(330);
    expect(all.totals.costUsd).toBeCloseTo(3.3);
    expect([all.from, all.to]).toEqual([900, 6000]);
    expect(all.series.map((b) => [b.start, b.tokens])).toEqual([[1000, 110], [2000, 220]]);
    expect(all.models.map((m) => m.model)).toEqual(['claude-opus-5-5', 'gpt-5.5']);
    expect(all.agents.map((a) => [a.id, a.tokens])).toEqual([['claude-code', 310], ['codex', 20]]);
    expect(all.agentSeries).toEqual([{ id: 'claude-code', tokens: [100, 210], costUsd: [1, 2.1] }, { id: 'codex', tokens: [10, 10], costUsd: [0.1, 0.1] }]);
    expect(all.bots).toEqual([{ dir: 'appu', tokens: 330, costUsd: 3.3, series: [110, 220] }]);
    expect(all.chats?.map((c) => c.threadId)).toEqual(['th_cloud', 'th_mac']);
    expect(all.sources.map((s) => s.id)).toEqual(['claude-code', 'codex']);
    expect(all.pricesAsOf).toBe('2026-11-02');
  });

  it('lines buckets up from the newest, and leaves out fields no computer gave', () => {
    const older = summary({ series: [{ start: 2000, tokens: 5, costUsd: 0 }], agentSeries: undefined, bots: undefined, chats: undefined });
    const plain = summary({ agentSeries: undefined, bots: undefined, chats: undefined });
    const all = addUpUsage([plain, older])!;
    expect(all.series.map((b) => b.tokens)).toEqual([100, 205]);
    expect(all.agentSeries).toBeUndefined();
    expect(all.bots).toBeUndefined();
    expect(all.chats).toBeUndefined();
  });

  it('adds up days, sessions, cache reads and output, and starts at the oldest history', () => {
    const mac = summary({
      days: [{ date: '2026-12-01', tokens: 100, costUsd: 1, cacheRead: 90 }, { date: '2026-12-02', tokens: 200, costUsd: 2, cacheRead: 150 }],
      sessions: 3, since: 500,
      series: [{ start: 1000, tokens: 100, costUsd: 1, cacheRead: 90 }, { start: 2000, tokens: 200, costUsd: 2, cacheRead: 150 }],
      agentSeries: [{ id: 'claude-code', tokens: [100, 200], costUsd: [1, 2], cacheRead: [90, 150] }],
      bots: [{ dir: 'appu', tokens: 300, costUsd: 3, series: [100, 200], cacheRead: 240, output: 10 }],
    });
    const cloud = summary({
      days: [{ date: '2026-12-02', tokens: 20, costUsd: 0.2, cacheRead: 10 }],
      sessions: 1, since: 800,
      series: [{ start: 1000, tokens: 0, costUsd: 0, cacheRead: 0 }, { start: 2000, tokens: 20, costUsd: 0.2, cacheRead: 10 }],
      agentSeries: [{ id: 'claude-code', tokens: [0, 20], costUsd: [0, 0.2], cacheRead: [0, 10] }],
      bots: [{ dir: 'appu', tokens: 20, costUsd: 0.2, series: [0, 20], cacheRead: 10, output: 2 }],
    });
    const all = addUpUsage([mac, cloud])!;
    expect(all.days).toEqual([{ date: '2026-12-01', tokens: 100, costUsd: 1, cacheRead: 90 }, { date: '2026-12-02', tokens: 220, costUsd: 2.2, cacheRead: 160 }]);
    expect(all.sessions).toBe(4);
    expect(all.since).toBe(500);
    expect(all.series.map((b) => b.cacheRead)).toEqual([90, 160]);
    expect(all.agentSeries?.[0]?.cacheRead).toEqual([90, 160]);
    expect(all.bots).toEqual([{ dir: 'appu', tokens: 320, costUsd: 3.2, series: [100, 220], cacheRead: 250, output: 12 }]);
  });

  it('keeps the 20 chats that cost the most', () => {
    const many = (p: string) => summary({ chats: Array.from({ length: 15 }, (_, i) => ({ threadId: `${p}${i}`, tokens: 1, costUsd: i, last: 1 })) });
    const all = addUpUsage([many('a'), many('b')])!;
    expect(all.chats).toHaveLength(20);
    expect(all.chats![0]!.costUsd).toBe(14);
  });
});
