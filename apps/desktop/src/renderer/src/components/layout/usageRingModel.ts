/**
 * The rail's plan-limit rings, as numbers: per signed-in agent (each profile is its own account), up to two arcs of
 * what is left (the longer window outside, the shorter inside), toned by what is left, and how a rail with too little
 * room folds them: an agent's accounts into one, then the rest behind "+N". No React here.
 */
import type { LimitWindow, Provider, ProviderLimits } from '@appubot/protocol';
import { providerBase } from '@appubot/protocol';
import { windowLeft, windowOut } from '@appubot/chat-core';

/** green from 30% left, amber under it, red under 10% */
export type RingTone = 'ok' | 'low' | 'out';
export const RING_LOW_LEFT = 30;
export const RING_OUT_LEFT = 10;
export const toneOf = (left: number): RingTone => (left < RING_OUT_LEFT ? 'out' : left < RING_LOW_LEFT ? 'low' : 'ok');

export interface RingArc {
  window: LimitWindow;
  /** 0..100 */
  left: number;
  tone: RingTone;
  /** 0..1: how much of the window's time is still to come (its pace mark), when its length and reset are known */
  timeLeft?: number;
}

export interface UsageRing {
  /** the outer (longer) window first; none when the read failed with no numbers */
  arcs: RingArc[];
  /** the last read failed and there are no numbers: a dashed circle */
  failed: boolean;
  /** the least left of its arcs (100 when it has none) */
  least: number;
}

/** 0..1 of a window's time still to come, when its length and reset are known */
export function timeLeftOf(w: LimitWindow, now: number): number | undefined {
  if (!w.minutes || !w.resetsAt || w.resetsAt <= now) return undefined;
  return Math.max(0, Math.min(1, (w.resetsAt - now) / (w.minutes * 60_000)));
}

/** what is left of a window, 0 once used up (or the workspace's spend limit is reached) */
export const leftOf = (w: LimitWindow, l: ProviderLimits, now: number): number => (l.spendLimitReached || windowOut(w, now) ? 0 : windowLeft(w, now));

const general = (w: LimitWindow) => w.scope.kind === 'all' || w.scope.kind === 'rest';
/**
 * The windows a ring shows: a model held on a limit its meters don't show (`held:`, used up), else the windows that
 * count all its models (else all of them).
 */
function ringPool(l: ProviderLimits, now: number): LimitWindow[] {
  const held = l.windows.filter((w) => w.id.startsWith('held:') && windowOut(w, now));
  if (held.length) return held;
  const own = l.windows.filter((w) => !w.id.startsWith('held:'));
  return own.some(general) ? own.filter(general) : own;
}

/**
 * An account's ring: the windows of `ringPool`, the longest outside and the shortest inside. Nothing when it is signed
 * out, on an API key, or has neither numbers nor a failed read.
 */
export function usageRing(l: ProviderLimits | undefined, now = Date.now()): UsageRing | undefined {
  if (!l || l.status === 'signed_out' || l.status === 'unavailable') return undefined;
  const pool = ringPool(l, now);
  if (!pool.length) return l.status === 'error' ? { arcs: [], failed: true, least: 100 } : undefined;
  const byLength = [...pool].sort((a, b) => (b.minutes ?? Infinity) - (a.minutes ?? Infinity));
  const picked = byLength.length > 1 ? [byLength[0]!, byLength.at(-1)!] : [byLength[0]!];
  const arcs = picked.map((w) => {
    const left = leftOf(w, l, now);
    const timeLeft = timeLeftOf(w, now);
    return { window: w, left, tone: toneOf(left), ...(timeLeft !== undefined ? { timeLeft } : {}) };
  });
  return { arcs, failed: false, least: Math.min(...arcs.map((a) => a.left)) };
}

export interface RingEntry {
  /** the key of the ring (its first account's id) */
  key: string;
  /** the accounts behind it: one, or an agent's accounts folded together */
  accounts: { provider: Provider; limits: ProviderLimits }[];
  ring: UsageRing;
}

/** one ring per signed-in account that is on and has numbers or a failed read, in the agents' own order */
export function usageRings(limits: readonly ProviderLimits[], providers: readonly Provider[], now = Date.now()): RingEntry[] {
  return providers.flatMap((p) => {
    if (p.enabled === false || p.auth?.state === 'logged_out') return [];
    const l = limits.find((x) => x.providerId === p.id);
    const ring = usageRing(l, now);
    return l && ring ? [{ key: p.id, accounts: [{ provider: p, limits: l }], ring }] : [];
  });
}

/** an account's least left, failed reads last in line for "most left" */
const leftKey = (e: RingEntry) => (e.ring.failed ? -1 : e.ring.least);

/**
 * The rings a rail with room for `slots` shows: all of them; else each agent's accounts folded into one ring (showing
 * the account with the most left); else the ones with the least left, the rest behind one "+N" (N: hidden accounts).
 */
export function fitRings(rings: readonly RingEntry[], slots: number): { shown: RingEntry[]; hidden: RingEntry[] } {
  const room = Math.max(1, slots);
  if (rings.length <= room) return { shown: [...rings], hidden: [] };
  const byAgent = new Map<string, RingEntry[]>();
  for (const r of rings) {
    const k = providerBase(r.key);
    byAgent.set(k, [...(byAgent.get(k) ?? []), r]);
  }
  const folded = [...byAgent.values()].map((group): RingEntry => {
    if (group.length === 1) return group[0]!;
    const best = [...group].sort((a, b) => leftKey(b) - leftKey(a))[0]!;
    return { key: best.key, accounts: [...best.accounts, ...group.filter((g) => g !== best).flatMap((g) => g.accounts)], ring: best.ring };
  });
  if (folded.length <= room) return { shown: folded, hidden: [] };
  const keep = new Set([...folded].sort((a, b) => (a.ring.failed ? 100 : a.ring.least) - (b.ring.failed ? 100 : b.ring.least)).slice(0, room - 1));
  return { shown: folded.filter((r) => keep.has(r)), hidden: folded.filter((r) => !keep.has(r)) };
}

/** how many rings fit in `height` px: 36 px each, 6 px apart, keeping 12 px of slack (5 before it is measured) */
export function ringSlots(height: number | undefined): number {
  if (height === undefined) return 5;
  return Math.max(1, Math.floor((height - 12 + 6) / 42));
}

/**
 * A window's name from its length (within 5%): 5-hour, daily, weekly, monthly, N-hour or N min; `limit` with none.
 */
export type WindowName = { kind: '5h' | 'day' | 'week' | 'month' | 'limit' } | { kind: 'hours' | 'minutes'; count: number };
export function windowName(minutes: number | undefined): WindowName {
  if (!minutes) return { kind: 'limit' };
  const near = (x: number) => Math.abs(minutes - x) <= x * 0.05;
  if (near(300)) return { kind: '5h' };
  if (near(1440)) return { kind: 'day' };
  if (near(10_080)) return { kind: 'week' };
  if (near(43_200) || near(40_320)) return { kind: 'month' };
  if (minutes % 60 === 0) return { kind: 'hours', count: minutes / 60 };
  return { kind: 'minutes', count: minutes };
}

/** time to a reset: "14m", "2h 14m", "4d 6h" (up to the next minute); undefined once it has passed */
export function countdownParts(ms: number): { d: number; h: number; m: number } | undefined {
  if (!(ms > 0)) return undefined;
  const mins = Math.ceil(ms / 60_000);
  return { d: Math.floor(mins / 1440), h: Math.floor((mins % 1440) / 60), m: mins % 60 };
}

/** a custom agent's answer to its usage command (`Provider.usageCommand`), for its own rail button */
export interface AgentText { provider: Provider; text: string }

/** the signed-in, switched-on custom agents with a usage command that have answered it, in the agents' order */
export function agentTexts(limits: readonly ProviderLimits[], providers: readonly Provider[]): AgentText[] {
  return providers.flatMap((p) => {
    if (!p.usageCommand || p.enabled === false || p.auth?.state === 'logged_out') return [];
    const text = limits.find((l) => l.providerId === p.id)?.text?.trim();
    return text ? [{ provider: p, text }] : [];
  });
}
