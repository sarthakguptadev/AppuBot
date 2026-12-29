/**
 * The Usage page as cards: a limit's name, what is left of it and when it starts over, how much is used, and, once it
 * runs low or out, a sentence on what to do. Words and numbers only: each app draws them.
 */
import { APPUBOT_AI_NAME, type BrainStatus, type Credits, type LimitWindow, type ProviderLimits } from '@appubot/protocol';
import { brainMeters, type BrainMeter } from './brainUsage';
import { bytes } from './format';
import { t, tn } from './i18n';
import { backInText, carriesOn, extraUsageText, limitTone, limitsStatusText, resetText, runsOutText, windowLeft, windowOut, type LimitTone } from './limits';
import { creditMeters, creditsLeftOf, creditsNumber, creditsRenewal, type CreditMeter } from './usageCredits';
import { shortDate } from './cloud';

const DAY = 86_400_000;

export interface UsageCard {
  id: string;
  title: string;
  /** what is left and when it starts over: "312 of 500 left · Renews 14 Jan" */
  line: string;
  /** how much is used, 0..100: 100 only once nothing is left, at least 1 once some is used; absent: an amount without a size */
  used?: number;
  tone: LimitTone;
  /** what to do, once it is low or used up */
  note?: string;
  /** a bigger plan is what helps: a tap on the note opens the plans */
  plans?: true;
}

/** Who can do something about the plan: `own` it can grow, `top` there is no bigger one, `member` someone else pays for it. */
export type PlanReach = 'own' | 'top' | 'member';

const usedOf = (left: number, total: number): number => {
  if (left <= 0) return 100;
  const used = total > 0 ? ((total - left) / total) * 100 : 0;
  return used <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(used)));
};

type Note = Pick<UsageCard, 'note' | 'plans'>;

function creditNote(m: CreditMeter, c: Credits, reach: PlanReach, now: number): Note {
  if (m.tone === 'ok') return {};
  if (reach === 'member') return { note: t('usage.card.creditsOwner') };
  if (m.id !== 'month') return c.month ? {} : { note: t(m.tone === 'out' ? 'usage.card.freeOut' : 'usage.card.keepRunning'), plans: true };
  if (reach === 'top') return m.tone === 'out' && c.month && c.month.next !== null ? { note: t('usage.card.creditsTop', { date: shortDate(c.month.endsAt, now) }) } : {};
  return { note: t(m.tone === 'out' ? 'usage.card.creditsOut' : 'usage.card.creditsLow'), plans: true };
}

const creditTitle = (m: CreditMeter): string => m.id === 'ai' ? APPUBOT_AI_NAME : t(m.free ? 'credits.entry.free' : m.id === 'computer' ? 'credits.entry.added' : 'credits.title');

/** The month's credits, Free's one, and the ones bought. */
export function creditCards(c: Credits, reach: PlanReach, now = Date.now()): UsageCard[] {
  const renewal = creditsRenewal(c, now);
  return [
    ...creditMeters(c).map((m, i): UsageCard => ({
      id: `credits:${m.id}:${i}`,
      title: creditTitle(m),
      line: [creditsLeftOf(m), m.id === 'month' ? renewal : undefined].filter(Boolean).join(' · '),
      used: usedOf(m.left, m.total),
      tone: m.tone,
      ...creditNote(m, c, reach, now),
    })),
    ...(c.bought > 0 ? [{ id: 'credits:bought', title: t('credits.entry.bought'), line: t('brain.meter.left', { amount: creditsNumber(c.bought) }), tone: 'ok' as const }] : []),
  ];
}

function brainNote(m: BrainMeter, reach: PlanReach): Note {
  if (m.tone === 'ok') return {};
  if (m.id === 'freeWeek') return { note: t('usage.card.keepRunning'), plans: true };
  if (reach !== 'own') return { note: t('usage.card.storageTop') };
  return { note: t(m.tone === 'out' ? 'usage.card.storageOut' : 'usage.card.storageLow'), plans: true };
}

/** The free week and the storage. */
export function brainCards(status: BrainStatus | null | undefined, reach: PlanReach, now = Date.now()): UsageCard[] {
  return brainMeters(status, now).map((m) => {
    const left = Math.max(0, m.cap - m.used);
    return {
      id: m.id,
      title: t(`brain.meter.${m.id}`),
      line: m.id === 'freeWeek' ? t('brain.meter.left', { amount: tn('prefs.storage.days', Math.ceil(left / DAY)) }) : t('brain.meter.of', { used: bytes(m.used), cap: bytes(m.cap) }),
      used: usedOf(left, m.cap),
      tone: m.tone,
      ...brainNote(m, reach),
    };
  });
}

function windowCard(l: ProviderLimits, w: LimitWindow, name: string, now: number): UsageCard {
  const left = windowLeft(w, now);
  const used = windowOut(w, now);
  // a workspace's spending cap holds every window, whatever is left of it, until someone raises the cap
  const out = used || !!l.spendLimitReached;
  const tone = l.spendLimitReached ? 'out' : limitTone(left, out, carriesOn(l));
  return {
    id: `${l.providerId}:${w.id}`,
    title: `${name} · ${w.label}`,
    line: l.status === 'error' ? limitsStatusText(l, now) : l.spendLimitReached ? t('shared.limit.reached') : tone === 'out' ? backInText(w.resetsAt, now) : [resetText(w.resetsAt, now), runsOutText(w, now)].filter(Boolean).join(' · '),
    used: out ? 100 : usedOf(Math.max(left, 1), 100),
    tone,
    ...(tone === 'low' ? { note: t('usage.card.limitLow') } : tone === 'out' ? { note: t('usage.card.limitOut') } : {}),
  };
}

/** One AI account's plan limits, a card for each window, then what it spends past them. */
export function limitCards(l: ProviderLimits, name: string, now = Date.now()): UsageCard[] {
  return [
    ...l.windows.map((w) => windowCard(l, w, name, now)),
    ...(l.extra?.inUse || l.extra?.usedUsd !== undefined ? [{ id: `${l.providerId}:extra`, title: `${name} · ${t('shared.limit.extraUsage')}`, line: extraUsageText(l.extra), tone: 'ok' as const }] : []),
  ];
}
