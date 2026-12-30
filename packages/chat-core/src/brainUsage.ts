/**
 * The cloud brain's plan caps and usage as meters (the apps' Usage page and Settings), and which prompt to choose a
 * plan, if any, a person sees now. Numbers only: each app words them.
 */
import type { BrainNotice, BrainStatus } from '@appubot/protocol';
import { limitTone, type LimitTone } from './limits';

const DAY = 86_400_000;
/** the free plan's cloud week */
export const BRAIN_FREE_DAYS = 7;
/** the free week's prompt shows from this many days before it ends */
export const BRAIN_ENDING_DAYS = 2;

export type BrainMeterId = 'freeWeek' | 'storage';

export interface BrainMeter {
  id: BrainMeterId;
  used: number;
  cap: number;
  /** what's left, 0..100 */
  left: number;
  tone: LimitTone;
}

const meter = (id: BrainMeterId, used: number, cap: number): BrainMeter => {
  const safeCap = Math.max(1, cap);
  const left = Math.max(0, Math.min(100, Math.round(((safeCap - used) / safeCap) * 100)));
  const out = used >= cap;
  return { id, used, cap, left, tone: limitTone(left, out, false) };
};

/** Whole days left of the free week (1 on its last day, 0 once it ended); null on a paid plan. */
export function brainDaysLeft(status: BrainStatus | null | undefined, now = Date.now()): number | null {
  const end = status?.caps?.cloudEndsAt;
  if (end === null || end === undefined) return null;
  return Math.max(0, Math.ceil((end - now) / DAY));
}

/** The meters a plan has: the free week (days) and storage. Its Usage Credits have their own (`usageCredits.ts`). */
export function brainMeters(status: BrainStatus | null | undefined, now = Date.now()): BrainMeter[] {
  const caps = status?.caps;
  const usage = status?.usage;
  if (!status?.enabled || !caps || !usage) return [];
  const out: BrainMeter[] = [];
  if (caps.cloudEndsAt !== null) {
    const leftMs = Math.max(0, caps.cloudEndsAt - now);
    out.push(meter('freeWeek', BRAIN_FREE_DAYS * DAY - Math.min(BRAIN_FREE_DAYS * DAY, leftMs), BRAIN_FREE_DAYS * DAY));
  }
  out.push(meter('storage', usage.storageBytes, caps.storageBytes));
  return out;
}

/**
 * The prompt to choose a plan the person sees now, most pressing first: the free week over (cloud chat stopped),
 * the storage used up, the free week ending soon. Null: none. Free with no credit isn't told so: it may never have had
 * any (the credit comes with the week), and a reply it has no AI for says to join a plan itself.
 */
export type BrainOffer =
  | { kind: 'ended' }
  | { kind: 'limit'; limit: 'storage' }
  | { kind: 'ending'; daysLeft: number };

export function brainOffer(o: { status: BrainStatus | null | undefined; error?: string | undefined; notice?: BrainNotice | null }, now = Date.now()): BrainOffer | null {
  const { status } = o;
  // (a plan chosen since: the notice the app still holds is about the week before it)
  const paid = !!status && status.plan !== 'free';
  if (!paid && (o.error === 'free_ended' || o.notice?.code === 'free_ended')) return { kind: 'ended' };
  const days = brainDaysLeft(status, now);
  if (days === 0) return { kind: 'ended' };
  const meters = brainMeters(status, now);
  const out = (id: BrainMeterId) => meters.find((m) => m.id === id && m.tone === 'out');
  if (out('storage')) return { kind: 'limit', limit: 'storage' };
  if (days !== null && days <= BRAIN_ENDING_DAYS) return { kind: 'ending', daysLeft: days };
  return null;
}
