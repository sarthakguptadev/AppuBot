/**
 * The person's own AI plans for the cloud computers (protocol `planSignIn.ts`), through the Mac's core
 * (`brain.plan*`; in the web app the page itself, web/webCore.ts): each plan and its connection, the sign-in in
 * progress followed until it ends, the code a maker's page shows sent back, a disconnect. Only while the account's
 * brain is on; a sign-in keeps going with the Add dialog closed.
 */
import { create } from 'zustand';
import { PLAN_SIGN_IN_ENDED, type PlanId, type PlanSignIn, type PlansView } from '@appubot/protocol';
import { errorMessage } from '../../lib/gateway';
import { pushToast, ui } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { t } from '../../lib/i18n';
import { openedPlans } from '../billing/Locked';
import { useCloud } from '../cloud/cloudAccount';
import { brainCall, onBrainNotice, useBrain, useBrainOn } from './brainStore';
import { useWebBrainShown } from './webBrainStatus';

export const PLAN_NAMES: Record<PlanId, string> = { chatgpt: 'ChatGPT', claude: 'Claude', copilot: 'GitHub Copilot', grok: 'Grok', cursor: 'Cursor' };

/** how often a waiting sign-in is asked again */
export const PLAN_POLL_MS = 2_000;

export interface PlanStore {
  view: PlansView | null;
  /** reading the plans failed: why */
  error?: string;
  /** the sign-in in progress or just ended, by plan */
  signIn: PlanSignIn | null;
  /** the plan whose sign-in was asked for, until it is answered */
  starting: PlanId | null;
  /** a call in flight, by plan */
  busy: Partial<Record<PlanId, true>>;
  /** the plan's last refusal (a code not taken, too many sign-ins), by plan */
  failed: Partial<Record<PlanId, string>>;
  /** Settings › Agents › Add is asked to open at this plan */
  openAt: PlanId | null;
}

export const usePlans = create<PlanStore>()(() => ({ view: null, signIn: null, starting: null, busy: {}, failed: {}, openAt: null }));

/** The AI plans can be connected here: the account's brain is on, in the desktop app or a tab, or that of a plan someone shares with the person, where their own plans run their bots too. */
export function usePlansHere(): boolean {
  const mac = useBrainOn();
  const web = useWebBrainShown();
  const shared = useCloud((s) => !!s.view?.signedIn && !!s.view.teams?.some((team) => team.brain));
  return mac || web || shared;
}

/** Opens Settings › Agents › Add at a cloud plan. */
export function openPlan(plan: PlanId): void {
  usePlans.setState({ openAt: plan });
  ui.openSettings('providers');
}

const setBusy = (plan: PlanId, on: boolean): void => usePlans.setState((s) => {
  const busy = { ...s.busy };
  if (on) busy[plan] = true; else delete busy[plan];
  return { busy };
});
const setFailed = (plan: PlanId, why: string | undefined): void => usePlans.setState((s) => {
  const failed = { ...s.failed };
  if (why) failed[plan] = why; else delete failed[plan];
  return { failed };
});

export async function loadPlans(): Promise<PlansView | null> {
  try {
    const view = await brainCall('brain.plans', {});
    usePlans.setState({ view, error: undefined });
    if (view.signIn && !ended(view.signIn)) follow(view.signIn);
    return view;
  } catch (e) {
    usePlans.setState({ error: errorMessage(e) });
    return null;
  }
}

const ended = (s: PlanSignIn): boolean => PLAN_SIGN_IN_ENDED.includes(s.state);

let polling: string | null = null;

/** Asks a sign-in again every PLAN_POLL_MS until it ends; done reads the plans again and says so. */
function follow(s: PlanSignIn): void {
  usePlans.setState({ signIn: s });
  if (ended(s)) { void finished(s); return; }
  if (polling === s.id) return;
  polling = s.id;
  const tick = async (): Promise<void> => {
    if (polling !== s.id) return;
    let now: PlanSignIn;
    try {
      now = await brainCall('brain.planSignInGet', { id: s.id });
    } catch {
      setTimeout(() => void tick(), PLAN_POLL_MS * 2);
      return;
    }
    if (polling !== s.id) return;
    usePlans.setState({ signIn: now });
    if (ended(now)) { polling = null; void finished(now); return; }
    setTimeout(() => void tick(), PLAN_POLL_MS);
  };
  setTimeout(() => void tick(), PLAN_POLL_MS);
}

async function finished(s: PlanSignIn): Promise<void> {
  if (s.state === 'done') {
    await loadPlans();
    pushDone({ title: t('brain.plan.connected', { name: PLAN_NAMES[s.plan] }), level: 'success' });
  }
}

/** the last one asked for: called off, its answer is for nobody */
let asked = 0;
/** what was asked before is over first: a plan's second sign-in would be answered with its first, still being called off */
let before: Promise<unknown> = Promise.resolve();

/** Starts a plan's sign-in: its steps show at once, its link and code when they come, followed until it ends. */
export async function signInPlan(plan: PlanId): Promise<void> {
  const me = ++asked;
  polling = null;
  usePlans.setState({ starting: plan, signIn: null });
  setBusy(plan, true);
  setFailed(plan, undefined);
  const run = before.then(async () => {
    if (me !== asked) return;
    const { signIn } = await brainCall('brain.planSignIn', { plan });
    if (!signIn) return;
    if (me === asked) follow(signIn);
    else if (!ended(signIn)) await brainCall('brain.planSignInCancel', { id: signIn.id });
  });
  before = run.catch(() => undefined);
  try {
    await run;
  } catch (e) {
    if (me === asked && !openedPlans(e)) setFailed(plan, errorMessage(e));
  } finally {
    if (me === asked) { usePlans.setState({ starting: null }); setBusy(plan, false); }
  }
}

/** Sends back the code the maker's page showed: false when it isn't a whole one. */
export async function sendPlanCode(s: PlanSignIn, code: string): Promise<boolean> {
  setBusy(s.plan, true);
  setFailed(s.plan, undefined);
  try {
    const now = await brainCall('brain.planSignInCode', { id: s.id, code });
    if (usePlans.getState().signIn?.id === s.id) usePlans.setState({ signIn: now });
    return true;
  } catch (e) {
    setFailed(s.plan, errorMessage(e));
    return false;
  } finally {
    setBusy(s.plan, false);
  }
}

/** Calls the sign-in off: gone here at once, and behind it at the backend, one that is still being started included. */
export function cancelPlanSignIn(): void {
  const { signIn: s, starting } = usePlans.getState();
  asked++;
  polling = null;
  usePlans.setState({ signIn: null, starting: null });
  if (starting) setBusy(starting, false);
  if (s && !ended(s)) before = before.then(() => brainCall('brain.planSignInCancel', { id: s.id })).catch(() => undefined);
}

export async function disconnectPlan(plan: PlanId): Promise<void> {
  setBusy(plan, true);
  try {
    await brainCall('brain.planDisconnect', { plan });
    await loadPlans();
    pushDone({ title: t('brain.plan.disconnected', { name: PLAN_NAMES[plan] }), level: 'success' });
  } catch (e) {
    pushToast({ title: t('brain.plan.disconnect'), body: errorMessage(e), level: 'error' });
  } finally {
    setBusy(plan, false);
  }
}

/**
 * A plan that stopped working on the cloud computers (`plan_reconnect`): its row turns to Reconnect, and a toast
 * opens Settings › Agents › Add at it. Call once.
 */
export function watchPlanNotices(): () => void {
  // the brain gone (the switch off, signed out): nothing of the plans stays
  const offBrain = useBrain.subscribe((now, before) => {
    if (before.view?.on && !now.view?.on) { polling = null; usePlans.setState({ view: null, error: undefined, signIn: null, starting: null, busy: {}, failed: {}, openAt: null }); }
  });
  const offNotices = onBrainNotice((n) => {
    if (n.code !== 'plan_reconnect' || !n.plan) return;
    void loadPlans();
  });
  return () => { offBrain(); offNotices(); };
}
