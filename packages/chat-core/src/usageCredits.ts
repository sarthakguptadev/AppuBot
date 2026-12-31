/**
 * Usage Credits in words and numbers (protocol `credits.ts`): the balance as a meter, when it renews, and what each
 * line of the history says. Credits only: the apps never show what one costs.
 */
import { modelDisplayName, type CreditEntry, type Credits } from '@appubot/protocol';
import { shapeShort, shortDate } from './cloud';
import { formatClockDuration } from './format';
import { intlLocale, t } from './i18n';
import type { LimitTone } from './limits';

/** An amount of credits, to two decimals and never rounded up ("499.97", "0.62"): one short reply uses a few hundredths. */
export function creditsNumber(n: number, locale = intlLocale()): string {
  // 1e-6: 0.29 * 100 is 28.999999999999996
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(Math.trunc(n * 100 + Math.sign(n) * 1e-6) / 100 || 0);
}

/** A line's amount with its sign: "−1.42", "+500", to two decimals. */
export function creditsChange(n: number, locale = intlLocale()): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 2, signDisplay: 'exceptZero' }).format(n);
}

export interface CreditMeter {
  /** `month`: the plan's; `computer`: good for cloud computers only (Free's, or added by support); `ai`: good for AppuBot AI only; `other`: good for something newer */
  id: 'month' | 'computer' | 'ai' | 'other';
  left: number;
  total: number;
  /** what's left, 0..100 */
  percent: number;
  tone: LimitTone;
  /** the free week's one credit */
  free?: true;
}

/** the free plan's credit (the backend's `plans.free.usageCredits`): for computers, with no end. Ones support adds for computers have another size or an end */
const FREE_CREDITS = 1;
const onlyFor = (r: Credits['restricted'][number], kind: string): boolean => r.kinds.length === 1 && r.kinds[0] === kind;
const isFree = (r: Credits['restricted'][number]): boolean => r.total === FREE_CREDITS && r.endsAt === undefined && onlyFor(r, 'computer');

/**
 * The buckets that have a size, as meters: the month's, then the restricted ones. What a paid account has left of its
 * free week's credits is still spent, but isn't shown beside the month's. The balance's own `level` colours
 * them while they are the ones running out (a bought balance keeps an empty month from reading as out).
 */
export function creditMeters(c: Credits): CreditMeter[] {
  const meter = (id: CreditMeter['id'], left: number, total: number): CreditMeter => {
    const percent = total > 0 ? Math.max(0, Math.min(100, (left / total) * 100)) : 0;
    return { id, left, total, percent, tone: c.level === 'empty' ? 'out' : c.level === 'low' ? 'low' : 'ok' };
  };
  return [
    ...(c.month ? [meter('month', c.month.left, c.month.total)] : []),
    ...c.restricted.filter((r) => !c.month || !(isFree(r) || onlyFor(r, 'deepseek'))).map((r) => ({ ...meter(onlyFor(r, 'computer') ? 'computer' : onlyFor(r, 'deepseek') ? 'ai' : 'other', r.left, r.total), ...(isFree(r) ? { free: true as const } : {}) })),
  ];
}

/** "312 of 500 left" */
export const creditsLeftOf = (m: Pick<CreditMeter, 'left' | 'total'>): string => t('credits.leftOf', { left: creditsNumber(m.left), total: creditsNumber(m.total) });

/** "Renews 14 Jan", "Ends 14 Jan" when the plan ends then, nothing without a month. */
export function creditsRenewal(c: Credits, now = Date.now()): string | undefined {
  if (!c.month) return undefined;
  return t(c.month.next === null ? 'credits.ends' : 'credits.renews', { date: shortDate(c.month.endsAt, now) });
}

/** Whether the credits someone had are used up. A new account on Free has had none yet: they come as its week begins, with its first chat. */
export const creditsSpent = (c: Credits | null | undefined): boolean => c?.level === 'empty' && (!!c.month || c.restricted.length > 0);

/** The prompt once nothing is left: a paid plan says when more come, Free (and an ending plan) don't. */
export function creditsOutText(c: Credits, now = Date.now()): { title: string; detail?: string } {
  const more = c.month && c.month.next !== null ? t('credits.moreOn', { date: shortDate(c.month.endsAt, now) }) : undefined;
  return { title: t('credits.out'), ...(more ? { detail: more } : {}) };
}

/** What a line says: what used them (or what they were), the bot it was for, and a computer's size and time. */
export function creditEntryText(e: CreditEntry): { title: string; bot?: string; detail?: string } {
  if (e.type !== 'use') return { title: t(`credits.entry.${e.type}`) };
  const title = e.kind === 'computer' ? t('brain.meter.computer') : e.kind === 'tool' ? t('credits.entry.tool') : e.model ? `${e.kind === 'claude' ? 'Claude ' : ''}${modelDisplayName(e.model)}` : e.kind === 'claude' ? 'Claude' : t('credits.entry.use');
  const detail = [
    ...(e.computer ? [shapeShort(e.computer)] : []),
    ...(e.kind === 'computer' && e.until !== undefined && e.until > e.at ? [formatClockDuration(Math.max(1, Math.floor((e.until - e.at) / 60_000)) * 60_000)] : []),
  ].join(' · ');
  return { title, ...(e.botName ? { bot: e.botName } : {}), ...(detail ? { detail } : {}) };
}
