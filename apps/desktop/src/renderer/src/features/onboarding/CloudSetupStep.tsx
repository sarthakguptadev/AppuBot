import { useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'motion/react';
import { BRAIN_FREE_DAYS, plansGiveCredits, setupComputer, setupTrialTerms, trialTry, withMachine } from '@appubot/chat-core';
import { Check, Cloud, ExternalLink, type IconComponent } from '../../components/ui/icons';
import { Button, Icon, StatusOrb } from '../../components/ui';
import { buyCloud, loadCloud, signInToCloud, useCloud } from '../cloud/cloudAccount';
import { soldOutText } from '../cloud/names';
import { machineParams, useT } from '../../lib/i18n';
import type { PlanPick } from './PlansStep';
import type { CloudStage, SetupComputer } from './setupFlow';
import { StepShell } from './StepShell';
import type { StepAction } from './ui';

/** how often the account is read while the browser has the sign-in or the checkout, or the computer is being made */
const WATCH_MS = 4000;
/** a computer that turned ready while this screen waited opens by itself, after a moment to read that it is */
const OPEN_AFTER_MS = 1100;

function Mark({ icon, tone = 'accent', spin }: { icon?: IconComponent; tone?: 'accent' | 'success' | 'quiet'; spin?: boolean }) {
  const look = tone === 'success' ? 'bg-success-soft text-success' : tone === 'quiet' ? 'bg-surface-3 text-fg-2' : 'bg-accent-soft text-accent';
  return (
    <motion.span
      initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.4, ease: [0.25, 1, 0.5, 1] }}
      className={`ab-pill flex size-20 items-center justify-center rounded-[24px] ${look}`}
    >
      {spin ? <StatusOrb loading state="working" size={40} /> : icon ? <Icon icon={icon} size={34} /> : null}
    </motion.span>
  );
}

interface Screen { mark: ReactNode; title: string; body?: ReactNode; note?: string; list?: SetupComputer[]; primary?: StepAction; second?: { title: string; onClick: () => void }; /** a quiet link under the note: the way on with this computer, where the footer's buttons are taken */ quiet?: boolean }

/**
 * Setup's cloud path after a plan is picked: the browser has the sign-in, then the checkout, then the computer is
 * made and opened. One screen that says where things stand and moves on by itself as the account changes (the Mac's
 * `cloudAccount.updated`, plus a read every few seconds while it waits), with the way to open the browser's page
 * again and, always, the way on with this computer instead.
 */
export function CloudSetupStep({ stage, pick, trialDays, trialPrice, opening, onOpen, onPlans, onOwn, onBack }: {
  stage: CloudStage;
  /** the plan picked on the screen before (none after a relaunch, or for someone who came to sign in) */
  pick: PlanPick | null;
  trialDays: number;
  /** what the trial's days cost ("$1"), absent while they are free */
  trialPrice?: string | undefined;
  opening: boolean;
  onOpen: (team?: string) => void;
  onPlans: () => void;
  onOwn: () => void;
  onBack: () => void;
}) {
  const t = useT();
  const { thisMachine } = machineParams();
  const busy = useCloud((s) => s.busy);
  const credits = useCloud((s) => plansGiveCredits(s.view?.catalog));
  const waiting = stage.kind === 'loading' || stage.kind === 'sign-in' || stage.kind === 'making' || (stage.kind === 'plans' && !!pick);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void loadCloud(true); }, WATCH_MS);
    return () => clearInterval(timer);
  }, [waiting]);

  // it turned ready while this screen was waiting for it: open it
  const waited = useRef(false);
  if (stage.kind === 'making' || (stage.kind === 'plans' && pick)) waited.current = true;
  const ready = stage.kind === 'ready' ? stage : null;
  useEffect(() => {
    if (!ready || !waited.current) return;
    const timer = setTimeout(() => onOpen(ready.team), OPEN_AFTER_MS);
    return () => clearTimeout(timer);
    // `onOpen` is the caller's latest; the computer is what this follows
  }, [ready?.team, ready?.name]);

  const own = withMachine(setupComputer().own, machineParams().machine);
  const useOwn = { title: own, onClick: onOwn };
  const screen = ((): Screen => {
    switch (stage.kind) {
      case 'loading':
        return { mark: <Mark spin />, title: t('onboarding.cloud.loading'), body: t('onboarding.cloud.moment'), second: useOwn };
      case 'sign-in':
        return {
          mark: <Mark icon={ExternalLink} />,
          title: t('onboarding.cloud.signIn'),
          body: t('onboarding.cloud.signInBody'),
          primary: { title: t('onboarding.cloud.signInAgain'), loading: !!busy.signIn, onClick: () => void signInToCloud() },
          second: useOwn,
        };
      case 'plans':
        return pick ? {
          mark: <Mark icon={ExternalLink} />,
          title: t('onboarding.cloud.checkout'),
          body: t('onboarding.cloud.checkoutBody'),
          note: setupTrialTerms(trialDays, trialPrice),
          primary: { title: t('onboarding.cloud.checkoutAgain'), loading: !!busy.checkout, onClick: () => void buyCloud(pick.plan, pick.interval, pick.members) },
          second: { title: t('onboarding.cloud.otherPlan'), onClick: onPlans },
          quiet: true,
        } : {
          mark: <Mark icon={Cloud} tone="quiet" />,
          title: t('onboarding.cloud.none'),
          body: stage.invites.length ? t('onboarding.cloud.noneInvited') : t('onboarding.cloud.noneBody'),
          primary: { title: t('onboarding.cloud.seePlans'), onClick: onPlans },
          second: useOwn,
        };
      case 'making':
        return {
          mark: <Mark spin />,
          title: t('onboarding.cloud.making'),
          body: stage.line || t('onboarding.cloud.makingBody'),
          note: t('onboarding.cloud.makingNote', { thisMachine }),
          // paid for and on its way: this computer is as well, not instead
          second: { title: t('onboarding.cloud.ownMeanwhile', { thisMachine }), onClick: onOwn },
        };
      case 'ready':
        // a returning account with more than one: each to open, or a start on this computer
        if (stage.computers) return { mark: <Mark icon={Cloud} tone="quiet" />, title: t('onboarding.cloud.welcomeBack'), list: stage.computers, second: useOwn };
        // the account's cloud brain on no plan: its free week, which starts when the app is first open there
        if (stage.free) {
          return {
            mark: <Mark icon={Cloud} />,
            title: t('onboarding.cloud.ready', { name: stage.name }),
            primary: { title: trialTry(BRAIN_FREE_DAYS), loading: opening, onClick: () => onOpen(stage.team) },
            second: useOwn,
          };
        }
        return {
          mark: <Mark icon={Check} tone="success" />,
          title: t('onboarding.cloud.ready', { name: stage.name }),
          body: t(credits ? 'onboarding.cloud.readyBodyCredits' : 'onboarding.cloud.readyBody', { thisMachine }),
          primary: { title: t('onboarding.cloud.open'), loading: opening, onClick: () => onOpen(stage.team) },
          second: useOwn,
        };
      case 'held':
        return {
          mark: <Mark icon={Cloud} tone="quiet" />,
          title: stage.label,
          body: stage.line,
          note: t('onboarding.cloud.heldNote'),
          primary: { title: t('onboarding.cloud.ownForNow', { thisMachine }), onClick: onOwn },
        };
      case 'sold-out':
        return {
          mark: <Mark icon={Cloud} tone="quiet" />,
          title: t('onboarding.cloud.soldOut'),
          body: soldOutText(),
          primary: { title: t('onboarding.cloud.own', { thisMachine }), onClick: onOwn },
        };
    }
  })();

  return (
    <StepShell
      hero={screen.mark}
      title={screen.title}
      body={screen.body}
      width="sm"
      onBack={opening ? undefined : onBack}
      primary={screen.primary}
      secondary={screen.second}
    >
      {screen.list ? <ComputerList computers={screen.list} opening={opening} onOpen={onOpen} /> : null}
      {screen.note ? <p className="text-center text-ui text-balance text-muted">{screen.note}</p> : null}
      {screen.quiet ? (
        <button type="button" onClick={onOwn} className="ab-pill squircle no-drag mx-auto mt-3 block rounded-control-sm px-3 py-1.5 text-ui text-muted hover:text-fg focus-visible:outline-none">
          {own}
        </button>
      ) : null}
    </StepShell>
  );
}

/** A returning account's computers, one row each: Open (a spinner on the one opening), or why it can't be opened. */
function ComputerList({ computers, opening, onOpen }: { computers: SetupComputer[]; opening: boolean; onOpen: (team?: string) => void }) {
  const t = useT();
  const [picked, setPicked] = useState<string | undefined>();
  return (
    <div className="squircle mx-auto flex w-full max-w-[400px] flex-col rounded-card bg-surface-2 p-1.5">
      {computers.map((c) => (
        <div key={c.team ?? ''} className="flex h-12 items-center gap-3 ps-3 pe-2">
          <Icon icon={Cloud} size={18} className="shrink-0 text-fg-2" />
          <span className="min-w-0 flex-1 truncate text-start text-copy font-medium text-fg">{c.name}</span>
          {c.label ? <span className="shrink-0 text-ui text-muted">{c.label}</span> : (
            <Button
              variant="primary" size="sm" loading={opening && picked === c.team} disabled={opening}
              onClick={() => { setPicked(c.team); onOpen(c.team); }}
            >
              {t('ctx.open')}
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
