/**
 * First-run setup's shape (pure): which steps there are, in which order, on which path, which stage dot each lights,
 * and where the person stands with the cloud computer. Setup shows what AppuBot does before it asks anything: the
 * welcome (what is free and what is paid), three slides and a demo bot. Then it asks one thing, where the bots work: a
 * cloud computer (the plans, the browser's sign-in and checkout, then the computer itself) or this one, free (the AI
 * its bots run on, permissions, a phone, and done).
 */
import type { CloudAccountView } from '@appubot/protocol';
import { computerDisplayName, computerSlot } from '@appubot/chat-core';
import { canWork, cloudPhase, computerAsView, extraComputers, hasComputer, ownComputerName, phaseWords, teamAsView } from '../cloud/cloudView';

export type OnboardingStep = 'welcome' | 'tour' | 'demo' | 'computer' | 'plans' | 'cloud' | 'agents' | 'permissions' | 'pair' | 'follow' | 'done';
/** the two ways through setup after the choice */
export type SetupPath = 'cloud' | 'local';

/** what AppuBot does, before anything is asked */
const INTRO_STEPS: readonly OnboardingStep[] = ['welcome', 'tour', 'demo'];
const CLOUD_STEPS: readonly OnboardingStep[] = ['plans', 'cloud'];

/** The path a step belongs to (none: the steps before the choice). */
export function pathOf(step: OnboardingStep): SetupPath | null {
  if (INTRO_STEPS.includes(step) || step === 'computer') return null;
  return CLOUD_STEPS.includes(step) ? 'cloud' : 'local';
}

/**
 * The steps of one path, in order. `offer`: the cloud computer can be had here (else there is no choice to make and
 * setup is this computer's alone). `permissions`: this computer has a permissions step (computer use exists on it).
 */
export function stepsFor(path: SetupPath | null, o: { offer: boolean; permissions: boolean }): OnboardingStep[] {
  const local: OnboardingStep[] = ['agents', ...(o.permissions ? ['permissions' as const] : []), 'pair', 'follow', 'done'];
  if (!o.offer) return [...INTRO_STEPS, ...local];
  return [...INTRO_STEPS, 'computer', ...(path === 'cloud' ? CLOUD_STEPS : local)];
}

/** The stage dots at the top of a step: what AppuBot does, where the bots work, setting it up, a phone, done. */
export const PHASES = ['intro', 'computer', 'setup', 'phone', 'done'] as const;
export type Phase = (typeof PHASES)[number];

/** The dot a step lights (the cloud path ends on its setup: the app opens on the cloud computer from there). */
export function phaseOf(step: OnboardingStep): Phase {
  switch (step) {
    case 'welcome': case 'tour': case 'demo': return 'intro';
    case 'computer': return 'computer';
    case 'plans': case 'cloud': case 'agents': case 'permissions': return 'setup';
    case 'pair': return 'phone';
    case 'follow': case 'done': return 'done';
  }
}

/** A step saved from before (a relaunch mid-setup, an older version's `cloud` pitch) that still exists on some path. */
export function knownStep(saved: string | null, o: { offer: boolean; permissions: boolean }): OnboardingStep {
  const all = new Set<string>([...stepsFor('cloud', o), ...stepsFor('local', o)]);
  return saved && all.has(saved) ? (saved as OnboardingStep) : 'welcome';
}

/** Where the person stands with a cloud computer, as setup's cloud steps show it. */
export type CloudStage =
  /** the account hasn't been read yet */
  | { kind: 'loading' }
  /** signed out: the browser's sign-in comes first */
  | { kind: 'sign-in' }
  /** signed in with nothing to open: a plan to pick (and any team that invited them) */
  | { kind: 'plans'; invites: { id: string; teamName: string }[] }
  /** no plan and sign-ups are closed */
  | { kind: 'sold-out' }
  /** paid for, being set up */
  | { kind: 'making'; line: string }
  /** a computer to open: the person's own first, else another; `computers` when the account has more than one to choose from */
  | { kind: 'ready'; team?: string; name: string; computers?: SetupComputer[] }
  /** theirs, but it can't be opened (payment on hold, a review, a plan that ended): what to do is in Billing */
  | { kind: 'held'; label: string; line: string };

/** One computer the account has, for a returning account's list: `label` says why it can't be opened ('' when it can). */
export interface SetupComputer { team?: string; name: string; label: string }

/** Every computer the account has (the person's own, any extra ones, each team's), in the computer menu's order. */
export function setupComputers(v: CloudAccountView | null | undefined, now = Date.now()): SetupComputer[] {
  if (!v?.signedIn) return [];
  const all: { team?: string; name: string; view: CloudAccountView }[] = [{ name: ownComputerName(v), view: v }];
  for (const c of extraComputers(v)) all.push({ team: computerSlot(c.id), name: c.name, view: computerAsView(v, c) });
  for (const t of v.teams ?? []) all.push({ team: t.team.id, name: computerDisplayName({ team: t.team.name }), view: teamAsView(v, t) });
  return all.filter((c) => hasComputer(c.view)).map(({ team, name, view }) => {
    const phase = cloudPhase(view);
    return { ...(team ? { team } : {}), name, label: canWork(phase) ? '' : phaseWords(phase, view, now).label };
  });
}

export function cloudStage(v: CloudAccountView | null | undefined, now = Date.now()): CloudStage {
  if (!v) return { kind: 'loading' };
  if (!v.signedIn) return { kind: 'sign-in' };
  const phase = cloudPhase(v);
  const computers = setupComputers(v, now);
  const choice = computers.length > 1 ? { computers } : {};
  if (hasComputer(v) && canWork(phase)) return { kind: 'ready', name: ownComputerName(v), ...choice };
  if (phase === 'provisioning') return { kind: 'making', line: phaseWords(phase, v, now).line };
  // another computer that works (an extra one, a team's) is somewhere to go, whatever the person's own plan's state
  const open = computers.find((c) => !c.label);
  if (open) return { kind: 'ready', ...(open.team ? { team: open.team } : {}), name: open.name, ...choice };
  const teams = (v.teams ?? []).map((t) => ({ t, tv: teamAsView(v, t) }));
  // a team just bought here: its computer is being set up
  const making = teams.find(({ tv }) => cloudPhase(tv) === 'provisioning');
  if (making) return { kind: 'making', line: phaseWords('provisioning', making.tv, now).line };
  if (phase === 'no-plan' || phase === 'sold-out') {
    const invites = (v.account?.invites ?? []).filter((i) => i.expiresAt > now).map((i) => ({ id: i.id, teamName: i.teamName }));
    return phase === 'sold-out' && !invites.length ? { kind: 'sold-out' } : { kind: 'plans', invites };
  }
  const w = phaseWords(phase, v, now);
  return { kind: 'held', label: w.label, line: w.line };
}

/**
 * Whether setup offers the cloud computer at all: not where this AppuBot has no cloud account (an older core), and
 * not while sign-ups are closed for someone with nothing to open. Offered while the account is still being read.
 */
export function cloudOffered(supported: boolean | null, v: CloudAccountView | null | undefined): boolean {
  if (supported === false) return false;
  if (!v) return true;
  return cloudStage(v).kind !== 'sold-out';
}
