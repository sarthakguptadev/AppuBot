import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { cloudCacheKey, trialDaysOf, trialPriceOf } from '@appubot/chat-core';
import { call } from '../../lib/actions';
import { activeComputer, localGateway } from '../../lib/gateway';
import { t, useT } from '../../lib/i18n';
import { COMPUTER_USE } from '../../lib/platform';
import { getState, setState } from '../../lib/store';
import { signInToCloud, useCloud } from '../cloud/cloudAccount';
import { switchComputer } from '../cloud/cloudClient';
import { markCloudWelcomed } from '../cloud/CloudWelcome';
import { useBrainOffer } from '../brain/BrainChatNotice';
import { markWhatsNewSeen } from '../whatsNew/WhatsNew';
import { AgentsStep } from './AgentsStep';
import { CloudSetupStep } from './CloudSetupStep';
import { ComputerStep } from './ComputerStep';
import { DemoStep } from './DemoStep';
import { DoneStep } from './DoneStep';
import { FollowStep } from './FollowStep';
import { HeardStep } from './HeardStep';
import { analyticsAgent } from '@appubot/chat-core/analytics';
import { track } from '../../lib/analytics';
import { useReachLocked } from '../billing/Locked';
import { PairStep } from './PairStep';
import { PermissionsStep } from './PermissionsStep';
import { PlansStep, type PlanPick } from './PlansStep';
import { cloudOffered, cloudStage, knownStep, pathOf, stepsFor, type OnboardingStep } from './setupFlow';
import { STEP_KEY } from './setupStep';
import { TourStep } from './TourStep';
import { StepContext } from './ui';
import { Welcome } from './Welcome';
import { cheapestMonthly, cloudPriceLine } from './offer';
import { EASE_OUT } from '../../lib/motion';

export type { OnboardingStep };

/** every step in one order, for which way a move slides */
const ORDER: readonly OnboardingStep[] = ['welcome', 'tour', 'demo', 'heard', 'computer', 'plans', 'cloud', 'agents', 'permissions', 'pair', 'follow', 'done'];

/** `?step=` picks one in a preview (the renderer mock: `?onboarding=1&step=computer`, with `&cloud=<state>` for the account). */
const PREVIEW_STEP = (import.meta.env.DEV || import.meta.env.VITE_APPUBOT_MOCK === '1') && typeof location !== 'undefined' ? new URLSearchParams(location.search).get('step') : null;
/** a preview of the cloud path's waiting screen as if a plan had just been picked (`&picked=1`) */
const PREVIEW_PICK: PlanPick | null = PREVIEW_STEP && typeof location !== 'undefined' && new URLSearchParams(location.search).get('picked') ? { plan: 'pro', interval: 'monthly' } : null;

function savedStep(): string | null {
  if (PREVIEW_STEP) return PREVIEW_STEP;
  try { return localStorage.getItem(STEP_KEY); } catch { return null; }
}

/** a step slides in from the side it comes from, a little, and fades */
const SLIDE = {
  enter: (dir: number) => ({ opacity: 0, x: 24 * dir }),
  center: { opacity: 1, x: 0, transition: { duration: 0.45, ease: EASE_OUT } },
  exit: (dir: number) => ({ opacity: 0, x: -16 * dir, transition: { duration: 0.18, ease: [0.4, 0, 1, 1] as const } }),
};

/**
 * First-run setup, one step at a time. What AppuBot does first, before anything is asked: the welcome (the tagline
 * and the bots to play with), three slides and a demo bot. Then where the bots work (`ComputerStep`):
 * a cloud computer (the plans, the browser's sign-in and checkout, the computer being made, then the app opens on it)
 * or this computer, free (the AI its bots run on, permissions, a phone, X, done). Back on every step, the stage dots
 * at the top, the main action in the same place at the bottom. Finishing on this computer saves `onboarded`, which
 * makes its first bot greet; finishing on the cloud computer puts it on screen (its own first bot greets there:
 * App.tsx) and marks this one set up too, so it is ready whenever it is picked.
 */
export function Onboarding({ onBegun }: {
  /** past the welcome */
  onBegun?: () => void;
}) {
  useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  // the account's cloud brain: its free week over shows the plans in place of trying it
  const brainEnded = useBrainOffer()?.kind === 'ended';
  const stage = cloudStage(view, Date.now(), { freeEnded: brainEnded });
  const [step, setStep] = useState<OnboardingStep>(() => knownStep(savedStep(), { offer: true, permissions: COMPUTER_USE }));
  const [dir, setDir] = useState(1);
  const [finishing, setFinishing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [pick, setPick] = useState<PlanPick | null>(PREVIEW_PICK);
  // the step on screen stays in the list, so the account arriving never pulls it away
  const offer = cloudOffered(supported, view) || step === 'computer' || pathOf(step) === 'cloud';
  const phones = !useReachLocked() || step === 'pair';
  const steps = useMemo(() => stepsFor(pathOf(step), { offer, permissions: COMPUTER_USE, phones }), [step, offer, phones]);
  // a new install starts on this version's notes: only later updates are announced
  useEffect(markWhatsNewSeen, []);
  useEffect(() => { try { localStorage.setItem(STEP_KEY, step); } catch { /* no storage */ } }, [step]);
  useEffect(() => { if (step !== 'welcome') onBegun?.(); }, [step, onBegun]);

  const goTo = (to: OnboardingStep) => {
    const forward = ORDER.indexOf(to) >= ORDER.indexOf(step);
    setDir(forward ? 1 : -1);
    setStep(to);
  };
  const i = steps.indexOf(step);
  const next = () => goTo(steps[Math.min(steps.length - 1, i + 1)]!);
  const back = () => goTo(steps[Math.max(0, i - 1)]!);
  /** a step's Skip: on, and counted for `onboarding_completed` */
  const [skipped, setSkipped] = useState<ReadonlySet<OnboardingStep>>(() => new Set());
  const skip = () => { setSkipped((s) => new Set(s).add(step)); next(); };
  const completed = () => track('onboarding_completed', { agent: analyticsAgent(getState().settings?.defaultProviderId), skipped_steps: skipped.size });
  /** the first step of setting this computer up */
  const own = () => goTo('agents');
  /** onto the cloud path: straight to the computer when there is one (or one on its way), else the plans */
  const cloud = () => goTo(stage.kind === 'ready' || stage.kind === 'making' || stage.kind === 'held' ? 'cloud' : 'plans');

  const finish = async (): Promise<boolean> => {
    setFinishing(true);
    const s = await call('settings.update', { onboarded: true }, { errorTitle: t('onboarding.saveFailed') });
    setFinishing(false);
    if (!s) return false;
    try { localStorage.removeItem(STEP_KEY); } catch { /* no storage */ }
    setState({ settings: s });
    completed();
    return true;
  };

  // the cloud computer on screen ends setup (App.tsx shows the app for it); this computer is marked set up as well
  const openCloud = async (team?: string): Promise<void> => {
    if (opening) return;
    setOpening(true);
    // its first-visit screen explains it beside this computer's bots ("nothing here changed", Transfer): someone who
    // took it in setup has none here, and its own first bot says hello
    markCloudWelcomed(cloudCacheKey(team));
    await switchComputer('cloud', team);
    if (activeComputer() === 'cloud') {
      completed();
      try { localStorage.removeItem(STEP_KEY); } catch { /* no storage */ }
      void localGateway().call('settings.update', { onboarded: true }).catch(() => undefined);
    }
    setOpening(false);
  };

  const cheapest = cheapestMonthly(view?.catalog);
  // a first plan starts with the trial: the lines that sell it say so, and what its days cost
  const trialDays = trialDaysOf(view?.catalog, view?.signedIn ? (view.account ?? {}) : null);
  const trialPrice = trialPriceOf(view?.catalog);
  // someone with an account: the browser's sign-in, then their cloud computer (or the plans) from there
  const signIn = () => { void signInToCloud(); goTo('cloud'); };

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-content">
      <StepContext.Provider value={step}>
      <AnimatePresence mode="wait" custom={dir} initial={false}>
        <motion.div
          key={step} custom={dir} variants={SLIDE} initial="enter" animate="center" exit="exit"
          className="flex min-h-0 flex-1 flex-col"
        >
          {step === 'welcome' ? <Welcome onNext={next} onSignIn={view?.signedIn ? undefined : signIn} /> : null}
          {step === 'tour' ? <TourStep onNext={next} onSkip={skip} onBack={back} /> : null}
          {step === 'demo' ? <DemoStep onNext={next} onBack={back} /> : null}
          {step === 'heard' ? <HeardStep onNext={next} onSkip={skip} onBack={back} /> : null}
          {step === 'computer' ? (
            <ComputerStep
              stage={stage} price={cloudPriceLine(cheapest, trialDays, trialPrice)} offered={offer}
              onCloud={cloud} onOwn={own} onBack={back}
              onHave={stage.kind === 'sign-in' ? signIn : undefined}
            />
          ) : null}
          {step === 'plans' ? <PlansStep stage={stage} onPicked={(p) => { setPick(p); goTo('cloud'); }} onOwn={own} onBack={back} /> : null}
          {step === 'cloud' ? (
            <CloudSetupStep
              // the picked plan's own trial: none on a plan without one (Ultra)
              stage={stage} pick={pick} trialDays={pick ? trialDaysOf(view?.catalog, view?.signedIn ? (view.account ?? {}) : null, pick.plan) : trialDays} trialPrice={trialPrice} opening={opening}
              onOpen={(team) => void openCloud(team)} onPlans={() => goTo('plans')} onOwn={own}
              // back to the plans a plan was picked on; anything else was reached from the choice (a computer that is
              // there already, "I already have one")
              onBack={() => goTo(pick && (stage.kind === 'sign-in' || stage.kind === 'plans' || stage.kind === 'loading') ? 'plans' : 'computer')}
            />
          ) : null}
          {step === 'agents' ? <AgentsStep onNext={next} onSkip={skip} onBack={back} /> : null}
          {step === 'permissions' ? <PermissionsStep onNext={next} onSkip={skip} onBack={back} /> : null}
          {step === 'pair' ? <PairStep onNext={next} onSkip={skip} onBack={back} /> : null}
          {step === 'follow' ? <FollowStep onNext={next} onBack={back} /> : null}
          {step === 'done' ? (
            <DoneStep
              onBack={back} onFinish={finish} finishing={finishing}
              // the cloud computer once more, in a line, for someone who has none
              onCloud={offer && (stage.kind === 'sign-in' || stage.kind === 'plans' || stage.kind === 'loading') ? cloud : undefined}
              trialDays={trialDays} trialPrice={trialPrice}
            />
          ) : null}
        </motion.div>
      </AnimatePresence>
      </StepContext.Provider>
    </div>
  );
}

