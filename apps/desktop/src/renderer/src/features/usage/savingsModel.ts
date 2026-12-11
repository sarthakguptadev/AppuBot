/**
 * What the subscriptions saved against paying API prices, over the Usage page's range: each subscription agent's API
 * cost against its plan's price for the days counted, the total saved, its pace over a year, what each $1 of plan
 * bought, and the day the plans had paid for themselves. No React here.
 */
import type { UsageSummary } from '@appubot/protocol';
import { agentKey } from './usageView';

export interface PlanTier { id: string; name: string; usd: number }
export interface PlanAgent { key: string; tiers: readonly PlanTier[]; default: string }

/** the agents billed by a subscription, each with its plans by monthly price and the plan picked until one is chosen */
export const PLAN_AGENTS: readonly PlanAgent[] = [
  { key: 'codex', default: 'plus', tiers: [
    { id: 'free', name: 'ChatGPT Free', usd: 0 }, { id: 'go', name: 'ChatGPT Go', usd: 8 }, { id: 'plus', name: 'ChatGPT Plus', usd: 20 },
    { id: 'pro100', name: 'ChatGPT Pro', usd: 100 }, { id: 'pro200', name: 'ChatGPT Pro', usd: 200 }, { id: 'pro500', name: 'ChatGPT Pro', usd: 500 },
  ] },
  { key: 'claude-code', default: 'pro', tiers: [{ id: 'pro', name: 'Claude Pro', usd: 20 }, { id: 'max100', name: 'Claude Max', usd: 100 }, { id: 'max200', name: 'Claude Max', usd: 200 }] },
  { key: 'gemini', default: 'pro', tiers: [{ id: 'pro', name: 'Google AI Pro', usd: 19.99 }, { id: 'ultra100', name: 'Google AI Ultra', usd: 99.99 }, { id: 'ultra200', name: 'Google AI Ultra', usd: 199.99 }] },
  { key: 'grok', default: 'supergrok', tiers: [
    { id: 'supergrok', name: 'SuperGrok', usd: 30 }, { id: 'xsuper', name: 'X Super', usd: 100 }, { id: 'xultra', name: 'X Ultra', usd: 200 }, { id: 'heavy', name: 'SuperGrok Heavy', usd: 300 },
  ] },
];
/** the choice that leaves an agent out (it runs on an API key) */
export const API_KEY = 'api';

export type PlanPicks = Readonly<Record<string, string>>;

export interface SavingsAgent {
  key: string;
  /** what the range's use would cost at API prices */
  apiUsd: number;
  /** the picked plan, undefined on an API key */
  tier?: PlanTier;
  /** the plan's price over the days counted (0 on an API key) */
  planUsd: number;
}

export interface Savings {
  agents: SavingsAgent[];
  /** the agents counted (not on an API key) */
  counted: SavingsAgent[];
  days: number;
  apiUsd: number;
  planUsd: number;
  saved: number;
  perDay: number;
  perYear: number;
  /** API cost per $1 of plan; undefined with no plan cost */
  valuePerDollar?: number;
  /** the first day the counted agents' API cost reached the plans' cost, and its number in the range (1-based) */
  paidOff?: { at: number; day: number };
}

const DAY = 86_400_000;
const midnight = (ts: number) => { const d = new Date(ts); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/** the range's days counted: from when the computer's history starts (or the first day with a cost, if earlier), at least 1 */
export function countedDays(data: Pick<UsageSummary, 'from' | 'to' | 'since' | 'days'>): number {
  const firstCost = data.days?.find((d) => d.costUsd > 0)?.date;
  const firstCostAt = firstCost ? new Date(`${firstCost}T00:00:00`).getTime() : Infinity;
  const start = Math.max(data.from, Math.min(data.since !== undefined ? midnight(data.since) : data.from, firstCostAt));
  return Math.max(1, Math.round((midnight(data.to) - start) / DAY) + 1);
}

/** the plan picked for an agent: the person's pick, else its default */
export function pickedTier(agent: PlanAgent, picks: PlanPicks): PlanTier | undefined {
  const id = picks[agent.key] ?? agent.default;
  return id === API_KEY ? undefined : agent.tiers.find((x) => x.id === id) ?? agent.tiers.find((x) => x.id === agent.default);
}

/** the savings over a summary, or null when no subscription agent has a cost in it */
export function savingsOf(data: UsageSummary, picks: PlanPicks): Savings | null {
  const cost = new Map<string, number>();
  for (const a of data.agents) cost.set(agentKey(a.id), (cost.get(agentKey(a.id)) ?? 0) + a.costUsd);
  const shown = PLAN_AGENTS.filter((p) => (cost.get(p.key) ?? 0) > 0);
  if (!shown.length) return null;
  const days = countedDays(data);
  const months = days >= 365 ? 12 : days / 30;
  const agents = shown.map((p): SavingsAgent => {
    const tier = pickedTier(p, picks);
    return { key: p.key, apiUsd: cost.get(p.key)!, ...(tier ? { tier } : {}), planUsd: tier ? tier.usd * months : 0 };
  });
  const counted = agents.filter((a) => a.tier);
  const apiUsd = counted.reduce((s, a) => s + a.apiUsd, 0);
  const planUsd = counted.reduce((s, a) => s + a.planUsd, 0);
  const saved = apiUsd - planUsd;
  const perDay = saved / days;
  const perYear = data.range === '1y' ? saved : perDay * 365;
  // the running API cost of the counted agents, bar by bar
  let paidOff: Savings['paidOff'];
  if (counted.length && planUsd > 0) {
    const keys = new Set(counted.map((a) => a.key));
    let run = 0;
    for (const [i, b] of data.series.entries()) {
      for (const s of data.agentSeries ?? []) if (keys.has(agentKey(s.id))) run += s.costUsd[i] ?? 0;
      if (run >= planUsd) {
        const at = Math.max(b.start, data.from);
        paidOff = { at, day: Math.round((midnight(at) - data.from) / DAY) + 1 };
        break;
      }
    }
  }
  return {
    agents, counted, days, apiUsd, planUsd, saved, perDay, perYear,
    ...(planUsd > 0 ? { valuePerDollar: apiUsd / planUsd } : {}),
    ...(paidOff ? { paidOff } : {}),
  };
}

const PICKS_KEY = 'appubot.usage.plans';
const FOLDED_KEY = 'appubot.usage.savingsFolded';

/** the plans picked on a computer ('local', 'cloud'), kept on this computer for the next launch */
export function loadPicks(computer: string): PlanPicks {
  try {
    const all = JSON.parse(localStorage.getItem(PICKS_KEY) ?? '{}') as Record<string, unknown>;
    const p = all[computer];
    return p && typeof p === 'object' && !Array.isArray(p) ? Object.fromEntries(Object.entries(p).filter(([, v]) => typeof v === 'string')) as PlanPicks : {};
  } catch { return {}; }
}

export function savePicks(computer: string, picks: PlanPicks): void {
  try {
    const all = JSON.parse(localStorage.getItem(PICKS_KEY) ?? '{}') as Record<string, unknown>;
    localStorage.setItem(PICKS_KEY, JSON.stringify({ ...(all && typeof all === 'object' ? all : {}), [computer]: picks }));
  } catch { /* storage unavailable: kept for this session */ }
}

/** whether the band is folded, the same on every computer */
export function loadFolded(): boolean {
  try { return localStorage.getItem(FOLDED_KEY) === '1'; } catch { return false; }
}

export function saveFolded(folded: boolean): void {
  try { if (folded) localStorage.setItem(FOLDED_KEY, '1'); else localStorage.removeItem(FOLDED_KEY); } catch { /* storage unavailable */ }
}

/** a plan's price: "$20", "$19.99" (whole dollars without cents) */
export const planPrice = (usd: number): string => `$${Number.isInteger(usd) ? usd : usd.toFixed(2)}`;
