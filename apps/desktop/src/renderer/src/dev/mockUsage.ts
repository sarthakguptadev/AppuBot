/** Dev-only: Settings › Usage in the browser preview, with made-up but plausible numbers (`?settings=usage`). */
import type { MethodParams, MethodResult, UsageBucket, UsageRange, UsageTotals } from '@appubot/protocol';
import { IDS } from './mockIds';

type Summary = MethodResult<'usage.summary'>;

/** a steady pseudo-random 0..1 per bucket, so the chart doesn't jump on every read */
const noise = (n: number): number => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};

const totals = (o: Partial<UsageTotals>): UsageTotals => {
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0, cacheSavingsUsd: 0, unpricedTokens: 0, requests: 0, ...o };
  return { ...t, tokens: t.input + t.output + t.cacheRead + t.cacheWrite };
};

/** the share of the range each model and agent had */
const MODELS = [
  { model: 'claude-opus-5-5', name: 'Claude Opus 5.5', share: 0.58, perM: 0.45 },
  { model: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', share: 0.24, perM: 0.22 },
  { model: 'gpt-5.5', name: 'GPT-5.5', share: 0.11, perM: 0.6 },
  // its cost as Grok logged it
  { model: 'grok-4.7-build', name: 'Grok 4.7 Build', share: 0.04, perM: 0.23 },
  { model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', share: 0.025, perM: 0.02 },
  { model: 'codex-auto-review', name: 'codex-auto-review', share: 0.005, perM: 0 },
];
const AGENTS = [
  { id: 'claude-code', name: 'Claude Code · Main', share: 0.54 },
  { id: 'claude-code@work', name: 'Claude Code · Work', share: 0.31 },
  { id: 'codex', name: 'Codex', share: 0.11 },
  { id: 'grok', name: 'Grok', share: 0.04 },
];

/** each bot's share of the bots' part, by folder */
const BOTS = [
  { dir: 'pixel', share: 0.24 }, { dir: 'rivet', share: 0.19 }, { dir: 'scout', share: 0.15 }, { dir: 'nova', share: 0.12 }, { dir: 'quill', share: 0.1 },
  { dir: 'juno', share: 0.08 }, { dir: 'tally', share: 0.07 }, { dir: 'echo', share: 0.05 }, { dir: 'appu', share: 0.6 }, { dir: 'ledger', share: 0.4 },
];

/** the chats that used the most, by their mock ids (mockData.ts) */
const CHATS = [{ id: IDS.appuGoa, share: 0.09 }, { id: IDS.expenses, share: 0.07 }, { id: IDS.appuScreens, share: 0.04 }, { id: IDS.appuDaily, share: 0.02 }];

const DAY = 86_400_000;
const RANGE_DAYS: Record<UsageRange, number> = { today: 1, '7d': 7, '30d': 30, '90d': 90, '1y': 365 };
const bucketOf = (range: UsageRange): Summary['bucket'] => (range === 'today' ? 'hour' : RANGE_DAYS[range] <= 45 ? 'day' : RANGE_DAYS[range] <= 120 ? 'week' : 'month');
const ymd = (ts: number): string => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

/** the range's bars: the hours of today, or its days added up by the day, week (from Monday) or month */
function mockSeries(range: UsageRange, k: number, now: number): { series: UsageBucket[]; days: { date: string; tokens: number; costUsd: number; cacheRead: number }[] } {
  const d = new Date(now);
  if (range === 'today') {
    const series = Array.from({ length: 24 }, (_, h) => {
      const start = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h).getTime();
      const busy = start > now ? 0 : h >= 9 && h <= 23 ? 0.4 + noise(h) : noise(h) * 0.1;
      const tokens = Math.round(busy * k * 9_000_000);
      return { start, tokens, costUsd: busy * k * 4.1, cacheRead: Math.round(tokens * 0.962) };
    });
    const t = series.reduce((a, b) => a + b.tokens, 0);
    return { series, days: t ? [{ date: ymd(now), tokens: t, costUsd: series.reduce((a, b) => a + b.costUsd, 0), cacheRead: Math.round(t * 0.962) }] : [] };
  }
  const n = RANGE_DAYS[range];
  // the computer's history starts 200 days back: older days are empty
  const days = Array.from({ length: n }, (_, i) => {
    const start = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (n - 1 - i)).getTime();
    const busy = now - start > 200 * DAY ? 0 : 0.25 + noise(start / DAY) * (new Date(start).getDay() % 6 === 0 ? 0.4 : 1);
    return { start, tokens: Math.round(busy * k * 140_000_000), costUsd: busy * k * 64 };
  });
  const bucket = bucketOf(range);
  const series: UsageBucket[] = [];
  for (const day of days) {
    const at = new Date(day.start);
    const fresh = !series.length || (bucket === 'day') || (bucket === 'week' ? at.getDay() === 1 : at.getDate() === 1);
    if (fresh) series.push({ start: day.start, tokens: 0, costUsd: 0, cacheRead: 0 });
    const b = series.at(-1)!;
    b.tokens += day.tokens; b.costUsd += day.costUsd; b.cacheRead! += Math.round(day.tokens * 0.962);
  }
  return { series, days: days.filter((x) => x.tokens > 0).map((x) => ({ date: ymd(x.start), tokens: x.tokens, costUsd: x.costUsd, cacheRead: Math.round(x.tokens * 0.962) })) };
}

export function mockUsageSummary(p: MethodParams<'usage.summary'>, share = 1): Summary {
  const range: UsageRange = p.range ?? '7d';
  const scope = p.scope ?? 'all';
  const q = new URLSearchParams(location.search);
  // `?usage=none`: nothing used yet (a new computer)
  if (q.get('usage') === 'none') return emptySummary(range, scope);
  // `?usage=fail`: the read fails
  if (q.get('usage') === 'fail') throw new Error('mock: usage read failed');
  // only the bots' part: about a third of it; one bot's part: its share of that
  const botShare = p.bot ? (BOTS.find((b) => b.dir === p.bot)?.share ?? 0.1) * 0.4 : 1;
  const k = (scope === 'bots' ? 0.34 : 1) * share * botShare;
  const now = Date.now();
  const d = new Date(now);
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const { series, days } = mockSeries(range, k, now);
  const tokens = series.reduce((s, b) => s + b.tokens, 0);
  const cost = series.reduce((s, b) => s + b.costUsd, 0);
  const split = (share: number, perM = cost / Math.max(1, tokens / 1e6)) => {
    const n = tokens * share;
    return totals({
      input: Math.round(n * 0.002), output: Math.round(n * 0.006), cacheRead: Math.round(n * 0.962), cacheWrite: Math.round(n * 0.03),
      costUsd: (n / 1e6) * perM, cacheSavingsUsd: (n / 1e6) * perM * 6.5, requests: Math.round(n / 210_000),
    });
  };
  const models = MODELS.map((m) => ({ model: m.model, name: m.name, priced: m.perM > 0, ...split(m.share, m.perM) }))
    .map((m) => (m.priced ? m : { ...m, costUsd: 0, cacheSavingsUsd: 0, unpricedTokens: m.tokens }));
  const sum = models.reduce((s, m) => s + m.costUsd, 0);
  const scale = sum / Math.max(cost, 1e-9);
  const shown = series.map((b) => ({ ...b, costUsd: b.costUsd * scale }));
  const old = q.get('usage') === 'old';
  // `?usage=one`: only Codex was used
  const agents = q.get('usage') === 'one' ? [{ id: 'codex', name: 'Codex', share: 1 }] : AGENTS;
  return {
    range, scope, from: range === 'today' ? midnight : series[0]!.start, to: now,
    totals: { ...split(1), costUsd: sum, cacheSavingsUsd: models.reduce((s, m) => s + m.cacheSavingsUsd, 0), unpricedTokens: models.reduce((s, m) => s + m.unpricedTokens, 0) },
    byBots: { tokens: Math.round(tokens * (k === 1 ? 0.34 : 1)), costUsd: sum * (k === 1 ? 0.34 : 1) },
    bucket: bucketOf(range),
    series: shown,
    models: models.sort((a, b) => b.costUsd - a.costUsd),
    agents: agents.map((a) => ({ id: a.id, name: a.name, ...split(a.share), costUsd: sum * a.share })),
    agentSeries: (() => {
      const weights = shown.map((_, i) => agents.map((a, n) => a.share * (0.5 + noise(i * 5 + n * 11))));
      return agents.map((a, n) => ({
        id: a.id,
        tokens: shown.map((b, i) => Math.round((b.tokens * weights[i]![n]!) / weights[i]!.reduce((x, y) => x + y, 0))),
        costUsd: shown.map((b, i) => (b.costUsd * weights[i]![n]!) / weights[i]!.reduce((x, y) => x + y, 0)),
        cacheRead: shown.map((b, i) => Math.round((b.tokens * 0.962 * weights[i]![n]!) / weights[i]!.reduce((x, y) => x + y, 0))),
      }));
    })(),
    sources: agents.map((a) => ({ id: a.id, name: a.name })),
    bots: (p.bot ? BOTS.filter((b) => b.dir === p.bot) : BOTS).map((b, n) => {
      const s = series.map((x, i) => Math.round(x.tokens * (p.bot ? 1 : b.share) * (p.bot ? 1 : 0.35 + 1.3 * noise(i * 7 + n * 13))));
      const n2 = s.reduce((a, v) => a + v, 0);
      return { dir: b.dir, tokens: n2, costUsd: p.bot ? sum : (cost * b.share * sum) / Math.max(cost, 1e-9), series: s, cacheRead: Math.round(n2 * 0.962), output: Math.round(n2 * 0.006) };
    }).sort((a, b) => b.tokens - a.tokens),
    chats: CHATS.map((c, n) => ({ threadId: c.id, tokens: Math.round(tokens * c.share), costUsd: sum * c.share, last: now - (n + 1) * 3_600_000, cacheRead: Math.round(tokens * c.share * 0.962), output: Math.round(tokens * c.share * 0.006) })),
    pricesAsOf: '2026-10-28',
    ...(old ? {} : {
      days: days.map((x) => ({ ...x, costUsd: x.costUsd * scale })),
      sessions: Math.max(1, Math.round(tokens / 9_000_000)),
      since: midnight - 200 * DAY + 9 * 3_600_000,
      ...(p.bot ? { bot: p.bot } : {}),
    }),
  };
}

function emptySummary(range: UsageRange, scope: NonNullable<MethodParams<'usage.summary'>['scope']>): Summary {
  const { series } = mockSeries(range, 0, Date.now());
  return { range, scope, from: series[0]!.start, to: Date.now(), totals: totals({}), byBots: { tokens: 0, costUsd: 0 }, bucket: bucketOf(range), series, models: [], agents: [], sources: [], bots: [], pricesAsOf: '2026-10-28', days: [], sessions: 0 };
}
