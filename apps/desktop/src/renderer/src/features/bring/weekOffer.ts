/**
 * The way into the cloud from this computer (the sidebar's cloud card, and Run bots in the cloud in the computers menu):
 * the free week where the account can still have it, signed out after the sign-in, else the plans.
 */
import { ui } from '../../lib/store';
import { useMayStartWeek } from '../brain/week';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudStart } from '../onboarding/cloudStart';
import { openFreeWeek } from './offer';

export function useWeekOffer(): { /** the free week's days, where that is what opens */ days: number | null; open: () => void } {
  const mayStart = useMayStartWeek();
  const days = useCloud((s) => s.view?.catalog?.freeCloud?.days);
  const signIn = useCloudStart();
  const out = useCloud((s) => !!s.view && !s.view.signedIn) ? signIn : undefined;
  const week = (mayStart || !!out) && !!days;
  return { days: week ? days : null, open: week ? out ?? openFreeWeek : () => ui.openPlans() };
}
