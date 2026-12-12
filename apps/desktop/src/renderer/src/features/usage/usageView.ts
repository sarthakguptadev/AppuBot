/**
 * The Usage page's numbers as the page shows them: the metric (cost, or tokens without cache reads), each agent's
 * series colour, shares, the chart's ticks and the amounts' formats. No React here, so it is tested on its own.
 */
import type { UsageSummary, UsageTotals } from '@appubot/protocol';
import { providerBase } from '@appubot/protocol';

export type UsageMetric = 'cost' | 'tokens';
/** the periods the page offers, newest day included */
export type UsagePeriod = '7d' | '30d' | '90d' | '1y';
export const USAGE_PERIODS: readonly UsagePeriod[] = ['7d', '30d', '90d', '1y'];

type Counts = Pick<UsageTotals, 'input' | 'output' | 'cacheRead' | 'cacheWrite'>;

/** tokens without cache reads (cache reads are often many times the rest) */
export const shownTokens = (t: { tokens: number; cacheRead?: number }): number => Math.max(0, t.tokens - (t.cacheRead ?? 0));

/** cached input over all input (cached, uncached and cache writes), 0..1; undefined with no input */
export function hitRate(t: Pick<Counts, 'input' | 'cacheRead' | 'cacheWrite'>): number | undefined {
  const all = t.input + t.cacheRead + t.cacheWrite;
  return all > 0 ? t.cacheRead / all : undefined;
}

/** "42.3%": a 0..1 share with one decimal */
export const percent1 = (x: number, locale?: string): string =>
  new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(x);

/**
 * "$1,234.56", "$0.42", "$0.00059": two decimals, or under a cent enough decimals for two significant digits (at most
 * 12); anything above zero below that is "<$0.000000000001".
 */
export function formatCost(n: number, locale?: string): string {
  const usd = (v: number, digits: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
  if (!Number.isFinite(n) || n <= 0) return usd(0, 2);
  if (n >= 0.01) return usd(n, 2);
  if (n < 1e-12) return `<${usd(1e-12, 12)}`;
  const digits = Math.min(12, Math.max(2, 1 - Math.floor(Math.log10(n))));
  return usd(n, digits);
}

/** every model used in the range has no price: no cost to show, rather than $0.00 */
export const nothingPriced = (data: Pick<UsageSummary, 'models'>): boolean => data.models.length > 0 && data.models.every((m) => !m.priced);

/** a cost on the chart's axis: the cost format ("$25.00"), compact from $1,000 ("$1.2K") */
export const axisCost = (n: number, locale?: string): string =>
  n >= 1000 ? new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(n) : formatCost(n, locale);

/** "1.15M", "28.22K", "950": compact with at most two decimals */
export const compact = (n: number, locale?: string): string =>
  new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 }).format(Math.max(0, n));

/** the full number, "1,154,320" */
export const whole = (n: number, locale?: string): string => new Intl.NumberFormat(locale).format(Math.round(n));

/** a row's amount for the metric */
export const metricOf = (metric: UsageMetric, r: { tokens: number; costUsd: number; cacheRead?: number }): number => (metric === 'cost' ? r.costUsd : shownTokens(r));

/** what an agent's id is a version of: a profile ("claude-code@work") counts as its agent */
export const agentKey = (id: string): string => providerBase(id);

const NAMED: Record<string, string> = {
  codex: 'var(--usage-lilac)',
  'claude-code': 'var(--usage-claude)',
  grok: 'var(--usage-cyan)',
};
const NEXT = ['var(--usage-pink)', 'var(--usage-green)', 'var(--usage-amber)', 'var(--usage-blue)'];
export const OTHER_COLOR = 'color-mix(in srgb, var(--ab-fg) 32%, transparent)';

/** each agent's series colour: Codex lilac, Claude orange, Grok cyan, then the others in their order, then grey */
export function seriesColors(keys: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  let next = 0;
  for (const k of keys) {
    if (out.has(k)) continue;
    out.set(k, NAMED[k] ?? NEXT[next++] ?? OTHER_COLOR);
  }
  return out;
}

export interface AgentTotal { key: string; name: string; tokens: number; costUsd: number; cacheRead: number; priced: boolean }

/**
 * The summary's agents with their profiles added together (one row per agent), each priced when any of its models
 * is; `name`: an agent's name for people from its id (else its first row's name before " · ").
 */
export function agentTotals(data: UsageSummary, name: (key: string) => string | undefined): AgentTotal[] {
  const out = new Map<string, AgentTotal>();
  for (const a of data.agents) {
    const key = agentKey(a.id);
    const row = out.get(key) ?? { key, name: name(key) ?? a.name.split(' · ')[0]!, tokens: 0, costUsd: 0, cacheRead: 0, priced: false };
    row.tokens += a.tokens; row.costUsd += a.costUsd; row.cacheRead += a.cacheRead;
    if (a.tokens > a.unpricedTokens) row.priced = true;
    out.set(key, row);
  }
  return [...out.values()];
}

/** the metric's sort: cost (rows with no price last) or tokens */
export function byMetric<T extends { tokens: number; costUsd: number; cacheRead?: number; priced?: boolean }>(rows: readonly T[], metric: UsageMetric): T[] {
  return [...rows].sort((a, b) => {
    if (metric === 'cost' && (a.priced === false) !== (b.priced === false)) return a.priced === false ? 1 : -1;
    return metricOf(metric, b) - metricOf(metric, a) || shownTokens(b) - shownTokens(a);
  });
}

/** each agent's part of each bar for the metric, agents with the most tokens over the range first */
export function chartStacks(data: UsageSummary, metric: UsageMetric): { key: string; values: number[] }[] {
  const rows = new Map<string, { key: string; values: number[]; tokens: number }>();
  for (const a of data.agentSeries ?? []) {
    const key = agentKey(a.id);
    const row = rows.get(key) ?? { key, values: data.series.map(() => 0), tokens: 0 };
    a.tokens.forEach((t, i) => {
      const shown = Math.max(0, t - (a.cacheRead?.[i] ?? 0));
      row.values[i]! += metric === 'cost' ? (a.costUsd[i] ?? 0) : shown;
      row.tokens += shown;
    });
    rows.set(key, row);
  }
  return [...rows.values()].filter((r) => r.values.some((v) => v > 0)).sort((a, b) => b.tokens - a.tokens).map(({ key, values }) => ({ key, values }));
}

/** about five round steps from 0 up past `max` */
export function niceTicks(max: number, count = 5): number[] {
  if (!(max > 0)) return [0];
  const raw = max / (count - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag);
  const top = Math.ceil(max / step) * step;
  const out: number[] = [];
  for (let v = 0; v <= top + step / 1e6; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

/** which bars get a label: every `n`th so labels are at least `gap` px apart, the newest always */
export function labelEvery(bars: number, width: number, label: number, gap = 24): number {
  if (bars <= 0 || width <= 0) return 1;
  return Math.max(1, Math.ceil((label + gap) / (width / bars)));
}

/** whether the computer answered with this page's numbers (one from before them can't filter or show days) */
export const tooOld = (data: UsageSummary): boolean => data.days === undefined;

/** whether the range had no use at all */
export const unused = (data: UsageSummary): boolean => data.totals.requests === 0 && data.totals.tokens === 0;

/** a folder's last part, whichever the slashes (a bot's folder name, as the computer counts it) */
export const folderName = (p: string | undefined): string => (p ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

/** which agent a model id is from, for its mark (undefined: unknown) */
export function modelAgent(model: string): string | undefined {
  const m = model.toLowerCase();
  if (/^(claude|anthropic)|opus|sonnet|haiku/.test(m)) return 'claude-code';
  if (/^(gpt|o\d|codex|openai)/.test(m)) return 'codex';
  if (/^grok/.test(m)) return 'grok';
  if (/^gemini/.test(m)) return 'gemini';
  if (/kimi/.test(m)) return 'kimi';
  return undefined;
}
