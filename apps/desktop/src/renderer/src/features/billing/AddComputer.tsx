import { useState } from 'react';
import { cloudText } from '@appubot/chat-core';
import { Dialog } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { addComputer, useCloud } from '../cloud/cloudAccount';
import { expectAddedComputer, forgetAddedComputer } from '../cloud/addedComputer';
import { PlanCards, usePlanChoice } from '../cloud/Paywall';
import { SettingsEmptyState } from '../settings/sections/shared';

/**
 * Add a computer: one more cloud computer of the person's own, for someone whose plan is live where the account sells
 * them (the rail's +, the menu under a computer's name, Billing). Billing's own plan cards for the personal plans,
 * monthly or yearly, each button adding that plan ("Add Starter"), with no trial: one more computer starts at its full
 * price. A pick opens its checkout in the browser and closes the dialog; the computer joins the rail while it is set
 * up and comes on screen once it is ready (features/cloud/addedComputer.ts).
 */
export function AddComputerDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const busy = useCloud((s) => !!s.busy.addComputer);
  const choice = usePlanChoice({ kind: 'personal' });
  const [picked, setPicked] = useState<string | null>(null);
  const pick = async (plan: Parameters<typeof addComputer>[0], interval: Parameters<typeof addComputer>[1]) => {
    setPicked(plan);
    expectAddedComputer();
    const ok = await addComputer(plan, interval);
    setPicked(null);
    if (ok) onClose(); else forgetAddedComputer();
  };
  return (
    <Dialog open={open} onClose={onClose} title={cloudText('addAComputer')} className="w-[min(1320px,calc(100vw-48px))]" bodyClassName="pb-6">
      {view?.catalog ? (
        <PlanCards view={view} choice={choice} layout="site" mode="add" loadingId={busy ? picked : null} onPick={(c, interval) => void pick(c.id, interval)} />
      ) : <SettingsEmptyState>{t('billing.plansOffline')}</SettingsEmptyState>}
    </Dialog>
  );
}
