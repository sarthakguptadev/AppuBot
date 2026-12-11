/**
 * All computers on the Usage page (the sidebar's filter on All): the answers each computer last gave for the range,
 * added up. Buckets line up from the newest (a computer on another clock still has as many days); the same agent,
 * model, bot folder or day on two computers counts as one row; the chats that used the most over all of them.
 */
import type { UsageSummary, UsageTotals } from '@appubot/protocol';

const TOTALS: (keyof UsageTotals)[] = ['input', 'output', 'cacheRead', 'cacheWrite', 'tokens', 'costUsd', 'cacheSavingsUsd', 'unpricedTokens', 'requests'];
/** as many chats as a computer lists */
const CHATS = 20;

function addTotals<T extends UsageTotals>(into: T, from: UsageTotals): T {
  for (const k of TOTALS) (into as UsageTotals)[k] += from[k] ?? 0;
  return into;
}

/** `b` added into `a` from their newest buckets (a has the length kept) */
function addAligned(a: number[], b: readonly number[]): number[] {
  const out = [...a];
  for (let i = 1; i <= Math.min(a.length, b.length); i++) out[a.length - i]! += b[b.length - i]!;
  return out;
}

/** a bot's or chat's cache reads and output added, when either has them */
function addParts(x: { cacheRead?: number; output?: number }, y: { cacheRead?: number; output?: number }): { cacheRead?: number; output?: number } {
  return {
    ...(x.cacheRead !== undefined || y.cacheRead !== undefined ? { cacheRead: (x.cacheRead ?? 0) + (y.cacheRead ?? 0) } : {}),
    ...(x.output !== undefined || y.output !== undefined ? { output: (x.output ?? 0) + (y.output ?? 0) } : {}),
  };
}

function byKey<T>(rows: readonly T[], key: (r: T) => string, add: (into: T, from: T) => T): T[] {
  const m = new Map<string, T>();
  for (const r of rows) { const k = key(r); const had = m.get(k); m.set(k, had ? add(had, r) : structuredClone(r)); }
  return [...m.values()];
}

export function addUpUsage(all: readonly UsageSummary[]): UsageSummary | null {
  const [first, ...rest] = all;
  if (!first) return null;
  if (!rest.length) return first;
  const series = first.series.map((b) => ({ ...b }));
  const zeros = () => first.series.map(() => 0);
  for (const a of rest) {
    for (let i = 1; i <= Math.min(series.length, a.series.length); i++) {
      const into = series[series.length - i]!; const from = a.series[a.series.length - i]!;
      into.tokens += from.tokens; into.costUsd += from.costUsd;
      if (from.cacheRead !== undefined) into.cacheRead = (into.cacheRead ?? 0) + from.cacheRead;
    }
  }
  const has = <K extends keyof UsageSummary>(k: K) => all.some((a) => a[k] !== undefined);
  const byCost = (x: { costUsd: number }, y: { costUsd: number }) => y.costUsd - x.costUsd;
  return {
    ...first,
    from: Math.min(...all.map((a) => a.from)),
    to: Math.max(...all.map((a) => a.to)),
    totals: all.slice(1).reduce((t, a) => addTotals(t, a.totals), { ...first.totals }),
    byBots: { tokens: all.reduce((n, a) => n + a.byBots.tokens, 0), costUsd: all.reduce((n, a) => n + a.byBots.costUsd, 0) },
    series,
    models: byKey(all.flatMap((a) => a.models), (m) => m.model, (x, y) => { addTotals(x, y); x.priced = x.priced || y.priced; return x; }).sort(byCost),
    agents: byKey(all.flatMap((a) => a.agents), (r) => r.id, (x, y) => addTotals(x, y)).sort(byCost),
    ...(has('agentSeries') ? {
      agentSeries: byKey(all.flatMap((a) => (a.agentSeries ?? []).map((s) => ({
        ...s, tokens: addAligned(zeros(), s.tokens), costUsd: addAligned(zeros(), s.costUsd), ...(s.cacheRead ? { cacheRead: addAligned(zeros(), s.cacheRead) } : {}),
      }))),
        (s) => s.id, (x, y) => ({
          ...x, tokens: addAligned(x.tokens, y.tokens), costUsd: addAligned(x.costUsd, y.costUsd),
          ...(x.cacheRead || y.cacheRead ? { cacheRead: addAligned(x.cacheRead ?? zeros(), y.cacheRead ?? []) } : {}),
        })),
    } : {}),
    ...(has('bots') ? {
      bots: byKey(all.flatMap((a) => (a.bots ?? []).map((b) => ({ ...b, series: addAligned(first.series.map(() => 0), b.series) }))),
        (b) => b.dir, (x, y) => ({ ...x, tokens: x.tokens + y.tokens, costUsd: x.costUsd + y.costUsd, series: addAligned(x.series, y.series), ...addParts(x, y) })).sort((x, y) => y.tokens - x.tokens),
    } : {}),
    ...(has('chats') ? { chats: all.flatMap((a) => a.chats ?? []).sort((x, y) => (y.costUsd - x.costUsd) || (y.tokens - x.tokens)).slice(0, CHATS) } : {}),
    sources: byKey(all.flatMap((a) => a.sources), (s) => s.id, (x) => x),
    pricesAsOf: all.map((a) => a.pricesAsOf).sort().at(-1)!,
    ...(has('days') ? {
      days: byKey(all.flatMap((a) => a.days ?? []), (d) => d.date, (x, y) => ({ ...x, tokens: x.tokens + y.tokens, costUsd: x.costUsd + y.costUsd, cacheRead: x.cacheRead + y.cacheRead }))
        .sort((x, y) => (x.date < y.date ? -1 : 1)),
    } : {}),
    ...(has('sessions') ? { sessions: all.reduce((n, a) => n + (a.sessions ?? 0), 0) } : {}),
    ...(has('since') ? { since: Math.min(...all.flatMap((a) => (a.since === undefined ? [] : [a.since]))) } : {}),
  };
}
