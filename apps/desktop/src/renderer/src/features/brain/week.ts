/**
 * The free week of someone who uses AppuBot on this computer already: whether their account can still have it, and its
 * start. It begins with their own press and never by itself: until then nothing here tells the cloud they are at this
 * computer, which is what starts it.
 */
import { ownPlanWorks, planPaused } from '@appubot/chat-core';
import type { BrainStatus, CloudAccountView } from '@appubot/protocol';
import { useCloud } from '../cloud/cloudAccount';
import { cloudClientReady } from '../cloud/cloudClient';
import { brainOwnView } from '../cloud/cloudView';
import { loadBrain, useBrain, weekAhead } from './brainStore';

type Status = Pick<BrainStatus, 'plan' | 'caps' | 'week'>;

/** The free week is theirs to begin: never had, not refused to them, no plan of their own (one on hold too), and on nobody else's. */
export const mayStartWeek = (view: CloudAccountView | null | undefined, status: Status | null | undefined): boolean =>
  brainOwnView(view) && weekAhead(status) && status?.week !== 'none' && !ownPlanWorks(view) && !planPaused(view) && !view?.teams?.length && !view?.account?.teams?.length;

export function useMayStartWeek(): boolean {
  const status = useBrain((s) => s.view?.status);
  return useCloud((s) => mayStartWeek(s.view, status));
}

/** how long the week may take to be read as begun */
const WEEK_TRIES_MS = [0, 500, 1_500, 3_000, 5_000];

/** Begins it: the cloud is told they are at this computer. False where it couldn't start. */
export async function beginWeek(): Promise<boolean> {
  const cloud = await cloudClientReady();
  await cloud.call('devices.presence', { foreground: true, desk: true });
  for (const ms of WEEK_TRIES_MS) {
    if (ms) await new Promise((r) => setTimeout(r, ms));
    await loadBrain(true);
    if (!weekAhead(useBrain.getState().view?.status)) return true;
  }
  return false;
}
