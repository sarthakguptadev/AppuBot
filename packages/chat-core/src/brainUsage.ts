/**
 * The cloud brain's plan caps and usage as meters (the apps' Usage page and Settings), and which prompt to choose a
 * plan, if any, a person sees now.
 */
import type { BrainNotice, BrainStatus } from '@appubot/protocol';
import { bytes } from './format';
import { t } from './i18n';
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
export function brainDaysLeft(status: Pick<BrainStatus, 'caps'> | null | undefined, now = Date.now()): number | null {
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

/** how long after a computer couldn't start its prompt stays */
export const LIMIT_OFFER_MS = 10 * 60_000;
type Plan = BrainStatus['plan'] | undefined;
/** a plan with a bigger one to choose */
const canGrow = (plan: Plan): boolean => !!plan && plan !== 'ultra';

/** What a computer that couldn't start asks a plan for: Free's own credit for one is used up, or everyone's for the day, or as many as the plan allows are on. */
export type ComputerLimit = 'computerCredit' | 'computerDay' | 'computers';
export function computerLimit(n: Pick<BrainNotice, 'code' | 'limit' | 'at' | 'creditsLeft' | 'day'> | null | undefined, plan: Plan, now: number): ComputerLimit | null {
  if (n?.code !== 'limit' || n.limit !== 'computer' || !canGrow(plan) || now - n.at > LIMIT_OFFER_MS) return null;
  if (n.day) return plan === 'free' ? 'computerDay' : null;
  if (n.creditsLeft === undefined) return 'computers';
  // a paid plan's credits come again with its month, and their own notice says so
  return plan === 'free' ? 'computerCredit' : null;
}

/**
 * The prompt to choose a plan the person sees now, most pressing first: the free week over (cloud chat stopped),
 * the storage used up, a computer that just couldn't start, the free week ending soon. Null: none. Free with no AI credit isn't
 * told so here: it may never have had any (the credit comes with the week), and a reply it has no AI for says to join a
 * plan itself.
 */
export type BrainOffer =
  | { kind: 'ended' }
  | { kind: 'limit'; limit: 'storage' | ComputerLimit }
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
  const stopped = computerLimit(o.notice, status?.plan, now);
  if (stopped) return { kind: 'limit', limit: stopped };
  if (days !== null && days <= BRAIN_ENDING_DAYS) return { kind: 'ending', daysLeft: days };
  return null;
}

/** What a plan's limit stopped, as the line beside it says it. */
export interface LimitLine {
  text: string;
  /** a bigger plan helps */
  plans: boolean;
  /** the same may work later (room was made, another computer stopped) */
  retry: boolean;
}

/** A message a limit kept from going out, by its refusal's code. Null: it failed for something else. `status`: null on a cloud whose plan isn't the person's own. */
export function sendLimit(code: string | undefined, status: BrainStatus | null | undefined): LimitLine | null {
  const plans = canGrow(status?.plan);
  const max = status?.caps?.uploadMaxBytes;
  if (code === 'too_large') return max ? { text: t('brain.offer.fileMax', { size: bytes(max) }), plans, retry: false } : null;
  if (code === 'storage_full') return { text: t('brain.offer.storage'), plans, retry: true };
  if (code === 'limit') return { text: t('brain.offer.chats'), plans, retry: true };
  return null;
}

/** A computer a limit kept from starting, or stopped, by its status's error. Null: something else did, or a paid plan's credits. */
export function computerLimitLine(error: { code: string; day?: true } | null | undefined, status: BrainStatus | null | undefined, now = Date.now()): LimitLine | null {
  const plan = status?.plan;
  if (!canGrow(plan)) return null;
  if (error?.code === 'no_credits' && error.day) return plan === 'free' ? { text: t('brain.offer.computerDay'), plans: true, retry: true } : null;
  if (error?.code === 'no_credits') return plan === 'free' ? { text: t('brain.offer.computerCredit'), plans: true, retry: false } : null;
  if (error?.code !== 'limit') return null;
  const ends = status?.caps?.cloudEndsAt ?? null;
  return ends !== null && ends <= now ? { text: t('brain.offer.ended'), plans: true, retry: false } : { text: t('brain.offer.computers'), plans: true, retry: true };
}
