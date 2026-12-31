import { useEffect, useState } from 'react';
import type { CloudInterval, CloudPlanId } from '@appubot/protocol';
import { plansGiveCredits, setupComputer, withMachine } from '@appubot/chat-core';
import { Button, Spinner } from '../../components/ui';
import { machineParams, useT } from '../../lib/i18n';
import { acceptInvite, busyKey, buyCloud, loadCloud, useCloud } from '../cloud/cloudAccount';
import { cloudPhase } from '../cloud/cloudView';
import { PlanCards, usePlanChoice } from '../cloud/Paywall';
import { TeamTile } from '../cloud/PlanParts';
import type { CloudStage } from './setupFlow';
import { StepShell } from './StepShell';

/** a plan picked here: what the next screen opens the checkout for again */
export interface PlanPick { plan: CloudPlanId; interval: CloudInterval; members?: number }

/**
 * Setup's plans: the one paywall (features/cloud/Paywall.tsx, the site's cards), with its Free card as the way on
 * with this computer. Picking a plan signs in first where needed and opens its checkout in the browser (`buyCloud`);
 * the next screen follows it from there. A team's invitation is answered here too.
 */
export function PlansStep({ stage, onPicked, onOwn, onBack }: {
  stage: CloudStage;
  onPicked: (pick: PlanPick) => void;
  onOwn: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const busy = useCloud((s) => s.busy);
  const choice = usePlanChoice();
  // the cloud whose plans give Usage Credits: a bot has a computer only while a job needs one
  const credits = useCloud((s) => plansGiveCredits(s.view?.catalog));
  const [asking, setAsking] = useState<string | null>(null);
  // the plans are public: read them once here if the account hasn't been yet
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (view) return;
    let live = true;
    void loadCloud(true).then((v) => { if (live && !v) setFailed(true); });
    return () => { live = false; };
  }, [view]);

  const pick = async (plan: CloudPlanId, interval: CloudInterval, members: number): Promise<void> => {
    const chosen: PlanPick = { plan, interval, ...(choice.kind === 'work' ? { members } : {}) };
    setAsking(plan);
    await buyCloud(chosen.plan, chosen.interval, chosen.members);
    setAsking(null);
    onPicked(chosen);
  };
  const invites = stage.kind === 'plans' ? stage.invites : [];
  const own = withMachine(setupComputer().own, machineParams().machine);

  return (
    <StepShell
      title={t(credits ? 'billing.choosePlan' : 'onboarding.plans.title')}
      body={t(credits ? 'onboarding.plans.bodyCredits' : 'onboarding.plans.body')}
      width="xl" tight
      onBack={onBack}
      secondary={{ title: own, onClick: onOwn }}
    >
      {invites.map((i) => (
        <div key={i.id} className="mx-auto mb-4 flex w-full max-w-[640px] items-center gap-3 squircle rounded-card bg-surface px-4 py-3 shadow-raised">
          <TeamTile name={i.teamName} size={36} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-copy font-medium text-fg">{t('onboarding.plans.invited', { team: i.teamName })}</div>
            <div className="truncate text-ui text-muted">{t('onboarding.plans.invitedLine')}</div>
          </div>
          <Button size="md" variant="primary" loading={!!busy[busyKey(`accept-${i.id}`)]} onClick={() => void acceptInvite(i.id)}>{t('onboarding.plans.join', { team: i.teamName })}</Button>
        </div>
      ))}
      {view ? (
        <PlanCards
          view={view} choice={choice} mode="buy"
          soldOut={cloudPhase(view) === 'sold-out'}
          loadingId={asking && (busy.checkout || busy.signIn) ? asking : null}
          onPick={(c, interval, members) => void pick(c.id as CloudPlanId, interval, members)}
          onFree={onOwn} freeLabel={own}
        />
      ) : (
        <div className="flex min-h-[220px] flex-col items-center justify-center gap-3 text-center">
          {failed ? (
            <>
              <p className="text-copy text-fg-2">{t('onboarding.plans.failed')}</p>
              <Button size="md" variant="secondary" onClick={() => { setFailed(false); void loadCloud(true).then((v) => { if (!v) setFailed(true); }); }}>{t('onboarding.tryAgain')}</Button>
            </>
          ) : <Spinner size={18} className="text-muted" />}
        </div>
      )}
    </StepShell>
  );
}
