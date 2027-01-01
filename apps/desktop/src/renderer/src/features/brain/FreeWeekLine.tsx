import { freeWeekLeft, freeWeekLine } from '@appubot/chat-core';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { hasPersonalPlan } from '../cloud/cloudView';
import { useOwnStatus } from './webBrainStatus';

/**
 * The days left of the free week, above the list of bots in a phone's browser: "5 days left · See plans", which opens
 * the plans. Nothing on a paid plan or once the week is over (that has its own screen). The list is there before the
 * days are read, so someone with no plan has the line's place kept until then: nothing under it moves.
 */
export function FreeWeekLine() {
  const t = useT();
  const now = useNow(60_000);
  const status = useOwnStatus();
  const own = useCloudLink((s) => s.computer === 'cloud' && !s.team);
  const noPlan = useCloud((s) => !!s.view?.signedIn && s.view.brain === true && !hasPersonalPlan(s.view));
  const days = freeWeekLine(status, own && noPlan, now);
  if (days === null) return null;
  if (days === 'coming') return <div aria-hidden data-free-week={days} className="h-8 shrink-0" />;
  return (
    <div data-free-week={days} className="flex h-8 shrink-0 items-center px-4">
      <button type="button" onClick={() => ui.openPlans()} className="no-drag relative min-w-0 truncate text-copy text-muted outline-none after:absolute after:-inset-x-2 after:-inset-y-3 focus-visible:text-fg">
        {freeWeekLeft(days)} · <span className="font-medium text-fg">{t('billing.seePlans')}</span>
      </button>
    </div>
  );
}
