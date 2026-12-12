import { describe, expect, it } from 'vitest';
import type { UsageSummary } from '@appubot/protocol';
import { agentTotals, axisCost, byMetric, chartStacks, compact, folderName, formatCost, hitRate, labelEvery, modelAgent, niceTicks, nothingPriced, percent1, seriesColors, shownTokens, tooOld } from './usageView';

const totals = (o: Partial<UsageSummary['totals']> = {}) => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, tokens: 0, costUsd: 0, cacheSavingsUsd: 0, unpricedTokens: 0, requests: 0, ...o });

describe('amounts', () => {
  it('shows costs with two decimals, and small ones to two significant digits', () => {
    expect(formatCost(1234.5, 'en-US')).toBe('$1,234.50');
    expect(formatCost(0.42, 'en-US')).toBe('$0.42');
    expect(formatCost(0.00059, 'en-US')).toBe('$0.00059');
    expect(formatCost(0.0012345, 'en-US')).toBe('$0.0012');
    expect(formatCost(0, 'en-US')).toBe('$0.00');
    expect(formatCost(1e-14, 'en-US')).toBe('<$0.000000000001');
  });

  it('shortens big numbers to at most two decimals', () => {
    expect(compact(1_154_320, 'en-US')).toBe('1.15M');
    expect(compact(28_224, 'en-US')).toBe('28.22K');
    expect(compact(950, 'en-US')).toBe('950');
    expect(axisCost(1200, 'en-US')).toBe('$1.2K');
    expect(axisCost(25, 'en-US')).toBe('$25.00');
    expect(percent1(0.4234, 'en-US')).toBe('42.3%');
  });

  it('leaves cache reads out of tokens, and rates the cache over all input', () => {
    expect(shownTokens({ tokens: 1000, cacheRead: 900 })).toBe(100);
    expect(shownTokens({ tokens: 10, cacheRead: 20 })).toBe(0);
    expect(hitRate({ input: 10, cacheRead: 80, cacheWrite: 10 })).toBe(0.8);
    expect(hitRate({ input: 0, cacheRead: 0, cacheWrite: 0 })).toBeUndefined();
  });
});

describe('agents and colours', () => {
  it('gives Codex, Claude and Grok their own colours, the rest in order, then grey', () => {
    const c = seriesColors(['claude-code', 'pi', 'codex', 'opencode', 'copilot', 'gemini', 'kimi', 'grok', 'cursor']);
    expect(c.get('codex')).toBe('var(--usage-lilac)');
    expect(c.get('claude-code')).toBe('var(--usage-claude)');
    expect(c.get('grok')).toBe('var(--usage-cyan)');
    expect([c.get('pi'), c.get('opencode'), c.get('copilot'), c.get('gemini')]).toEqual(['var(--usage-pink)', 'var(--usage-green)', 'var(--usage-amber)', 'var(--usage-blue)']);
    expect(c.get('kimi')).toBe(c.get('cursor'));
  });

  it('adds an agent’s profiles together and sorts by the metric, no price last', () => {
    const data = {
      agents: [
        { id: 'claude-code', name: 'Claude Code · Main', ...totals({ tokens: 100, cacheRead: 50, costUsd: 1 }) },
        { id: 'claude-code@work', name: 'Claude Code · Work', ...totals({ tokens: 300, cacheRead: 100, costUsd: 2 }) },
        { id: 'pi', name: 'Pi', ...totals({ tokens: 900, unpricedTokens: 900 }) },
      ],
    } as UsageSummary;
    const rows = agentTotals(data, (k) => (k === 'claude-code' ? 'Claude Code' : undefined));
    expect(rows.map((r) => [r.key, r.name, r.tokens, r.costUsd, r.priced])).toEqual([['claude-code', 'Claude Code', 400, 3, true], ['pi', 'Pi', 900, 0, false]]);
    expect(byMetric(rows, 'cost').map((r) => r.key)).toEqual(['claude-code', 'pi']);
    expect(byMetric(rows, 'tokens').map((r) => r.key)).toEqual(['pi', 'claude-code']);
  });

  it('stacks each agent’s part of each bar, the most tokens first', () => {
    const data = {
      series: [{ start: 1, tokens: 0, costUsd: 0 }, { start: 2, tokens: 0, costUsd: 0 }],
      agentSeries: [
        { id: 'codex', tokens: [10, 10], costUsd: [1, 1], cacheRead: [0, 0] },
        { id: 'claude-code', tokens: [100, 0], costUsd: [3, 0], cacheRead: [50, 0] },
        { id: 'claude-code@work', tokens: [0, 100], costUsd: [0, 3], cacheRead: [0, 50] },
        { id: 'grok', tokens: [0, 0], costUsd: [0, 0] },
      ],
    } as unknown as UsageSummary;
    expect(chartStacks(data, 'tokens')).toEqual([{ key: 'claude-code', values: [50, 50] }, { key: 'codex', values: [10, 10] }]);
    expect(chartStacks(data, 'cost')).toEqual([{ key: 'claude-code', values: [3, 3] }, { key: 'codex', values: [1, 1] }]);
  });

  it('knows a model’s agent from its id', () => {
    expect(modelAgent('claude-opus-5-5')).toBe('claude-code');
    expect(modelAgent('gpt-5.5')).toBe('codex');
    expect(modelAgent('grok-4.7-build')).toBe('grok');
    expect(modelAgent('mystery-1')).toBeUndefined();
  });
});

describe('the chart', () => {
  it('steps the axis in round numbers past the top', () => {
    expect(niceTicks(0)).toEqual([0]);
    expect(niceTicks(97)).toEqual([0, 25, 50, 75, 100]);
    expect(niceTicks(4.2)).toEqual([0, 2, 4, 6]);
    expect(niceTicks(0.3)).toEqual([0, 0.1, 0.2, 0.3]);
  });

  it('labels every nth bar so labels keep 24px apart', () => {
    expect(labelEvery(7, 700, 40)).toBe(1);
    expect(labelEvery(30, 600, 40)).toBe(4);
    expect(labelEvery(0, 600, 40)).toBe(1);
  });
});

describe('the answer', () => {
  it('is from a computer too old for the page when it has no days', () => {
    expect(tooOld({ days: undefined } as UsageSummary)).toBe(true);
    expect(tooOld({ days: [] } as unknown as UsageSummary)).toBe(false);
  });

  it('names a bot’s folder whichever the slashes', () => {
    expect(folderName('/Users/me/AppuBot/bots/rivet/')).toBe('rivet');
    expect(folderName('C:\\Users\\me\\bots\\pixel')).toBe('pixel');
    expect(folderName(undefined)).toBe('');
  });
});

describe('nothingPriced', () => {
  it('is true only when every model used has no price', () => {
    const m = (priced: boolean) => ({ priced }) as UsageSummary['models'][number];
    expect(nothingPriced({ models: [m(false)] })).toBe(true);
    expect(nothingPriced({ models: [m(false), m(true)] })).toBe(false);
    expect(nothingPriced({ models: [] })).toBe(false);
  });
});
