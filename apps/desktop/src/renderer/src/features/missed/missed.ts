/**
 * A routine that didn't run because this computer was off (or asleep, or AppuBot closed), said once with the cloud
 * beside it, where bots work with the computer off (`MissedCard`, at the foot of the bots list). This is the rule:
 * what the card says, to whom, and what its button does.
 *
 * Only where the account has the new cloud and no plan runs it, at most once a day however many were missed, and never
 * again once the person says so.
 */
import { create } from 'zustand';
import { clockTime, holdTime, ownPlanWorks, planPaused } from '@appubot/chat-core';
import type { BrainStatus, CloudAccountView, MissedRun } from '@appubot/protocol';
import { t, tn } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { loadBrain, useBrain, weekAhead } from '../brain/brainStore';
import { useCloud } from '../cloud/cloudAccount';
import { cloudClientReady } from '../cloud/cloudClient';
import { brainOwnView } from '../cloud/cloudView';
import { mayBring } from '../cloud/oneList';

const DAY = 86_400_000;
const KEY = 'appubot.missedRoutines';

/** what the person did with the card: put away at `at` (that day's is over, and what was found by then was said), or for good */
export interface MissedSeen { at: number; never?: boolean }
const read = (): MissedSeen => {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<MissedSeen> | null; return { at: Number(v?.at) || 0, ...(v?.never === true ? { never: true } : {}) }; } catch { return { at: 0 }; }
};
export const useMissedSeen = create<MissedSeen>()(read);
export function putAway(never = false): void {
  const seen: MissedSeen = { at: Date.now(), ...(never ? { never: true } : {}) };
  useMissedSeen.setState(seen);
  try { localStorage.setItem(KEY, JSON.stringify(seen)); } catch { /* kept for this run only */ }
}

/** What there is to say now: found in the last day, not said before, and nothing said today. */
export function missedToSay(runs: readonly MissedRun[] | undefined, seen: MissedSeen, now = Date.now()): MissedRun[] {
  if (seen.never || new Date(seen.at).toDateString() === new Date(now).toDateString()) return [];
  return (runs ?? []).filter((r) => r.found > seen.at && r.found > now - DAY);
}

/** What the cloud is to this person: their free week to start, or on; only the plans left; or nothing to offer. */
export type MissedOffer = 'start' | 'bring' | 'plans' | null;
export function missedOffer(view: CloudAccountView | null | undefined, status: Pick<BrainStatus, 'plan' | 'caps' | 'week'> | null | undefined, now = Date.now()): MissedOffer {
  if (!brainOwnView(view) || !status || ownPlanWorks(view) || planPaused(view) || view?.teams?.length || view?.account?.teams?.length) return null;
  if (mayBring(view, status.caps?.cloudEndsAt, now)) return 'bring';
  return status.week !== 'none' && weekAhead(status) ? 'start' : 'plans';
}

/** The card's two lines. Those that didn't run come before those that ran late. */
export function missedWords(runs: readonly MissedRun[], now = Date.now()): { title: string; line: string } {
  const skipped = runs.filter((r) => r.ranAt === undefined);
  const of = skipped.length ? skipped : runs;
  const [one] = of;
  if (!one) return { title: '', line: '' };
  const why = new Set(of.map((r) => r.why));
  // the computer off, AppuBot was closed too: true of both
  const reason = why.size === 1 ? t(`missed.${one.why}`) : why.has('asleep') ? '' : t('missed.closed');
  if (of.length > 1) return { title: tn(skipped.length ? 'missed.skipped' : 'missed.late', of.length), line: reason };
  return {
    title: one.ranAt === undefined ? t('missed.one', { name: one.name }) : t('missed.oneLate', { name: one.name, time: clockTime(one.ranAt).replaceAll(' ', '\u00a0') }),
    line: `${holdTime(one.at, now)} · ${reason}`,
  };
}

/** how long the week may take to be read as begun */
const WEEK_TRIES_MS = [0, 500, 1_500, 3_000, 5_000];

/**
 * The card's button. Someone who never had the free week starts it here: their cloud is told they are at this computer,
 * which is what starts it, and Bring your bots opens. Where it can't start, the plans.
 */
export async function runInCloud(offer: MissedOffer): Promise<void> {
  if (offer === 'start') {
    const cloud = await cloudClientReady();
    await cloud.call('devices.presence', { foreground: true, desk: true });
    for (const ms of WEEK_TRIES_MS) {
      if (ms) await new Promise((r) => setTimeout(r, ms));
      await loadBrain(true);
      if (!weekAhead(useBrain.getState().view?.status)) break;
    }
  }
  if (mayBring(useCloud.getState().view, useBrain.getState().view?.status?.caps?.cloudEndsAt)) ui.openModal({ kind: 'bring-bots' });
  else ui.openPlans();
}
