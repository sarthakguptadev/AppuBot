import type { CloudAccountView } from '@appubot/protocol';
import { serverPlaces } from '@appubot/chat-core';
import { setBillingPlans, type PlansTarget } from '../../lib/store';
import { useCloud } from '../cloud/cloudAccount';
import { cloudPhase, extraComputers, hasPersonalPlan, planCard, teamAsView, teamCard } from '../cloud/cloudView';
import { BILLING_PLANS_TITLE, settingAnchorId } from '../settings/nav';

/*
 * Which of Billing (a page of Settings) and the Plans screen an ask opens. `ui.openBilling` decides once, as it is asked:
 * the page, or the Plans screen where Billing would hold nothing but plans to pick. The account still loading opens the
 * page, which stays whatever the account turns out to be.
 */

/** what the Plans screen shows: a first plan to buy, a plan to change (the person's own, one more computer's of theirs, a team's), or the account still loading */
export type PlansShown = { kind: 'buy' } | { kind: 'own' } | { kind: 'computer'; id: string } | { kind: 'team'; team: string } | { kind: 'loading' };

const live = (view: CloudAccountView): boolean => {
  const phase = cloudPhase(view);
  return view.signedIn && hasPersonalPlan(view) && !!view.account?.subscription && phase !== 'export-only' && phase !== 'suspended';
};

/** the person's own plan can change now (no payment to fix, not ending) */
function ownChangeable(view: CloudAccountView, now: number): boolean {
  if (!live(view)) return false;
  const phase = cloudPhase(view);
  const own = planCard(view, phase, now);
  return !!own && !own.attention && phase !== 'ending';
}

/** a team this person runs whose plan can change now */
function changeableTeam(view: CloudAccountView, now: number): string | null {
  for (const entry of view.signedIn ? (view.teams ?? []) : []) {
    if (!entry.team.canManage || !entry.team.plan) continue;
    const phase = cloudPhase(teamAsView(view, entry));
    if (!teamCard(view, entry, now).attention && phase !== 'ending') return entry.team.id;
  }
  return null;
}

/** Billing holds nothing but plans to pick: signed out, or no plan of one's own, team, invite, other computer or server. */
export function onlyPlans(view: CloudAccountView): boolean {
  if (!view.signedIn) return true;
  return !hasPersonalPlan(view) && !(view.teams ?? []).length && !(view.account?.invites ?? []).length && !extraComputers(view).length && !serverPlaces(view).show;
}

/** Which plans `target` shows on `view`; null where none can be picked now (a payment to fix: Billing shows the fix). */
export function plansFor(view: CloudAccountView | null, target: PlansTarget, now = Date.now()): PlansShown | null {
  if (target.kind !== 'auto') return target;
  if (!view) return { kind: 'loading' };
  if (live(view)) return ownChangeable(view, now) ? { kind: 'own' } : null;
  const team = target.prefer === 'team' && !hasPersonalPlan(view) ? changeableTeam(view, now) : null;
  return team ? { kind: 'team', team } : { kind: 'buy' };
}

/** Billing asked for: the plans the Plans screen opens on in its place (nothing else in it, or asked for at its plans by Settings' search), or null for the page. */
export function billingPlans(view: CloudAccountView | null, target?: string, now = Date.now()): PlansTarget | null {
  if (target && target === settingAnchorId(BILLING_PLANS_TITLE)) {
    const shown = plansFor(view, { kind: 'auto' }, now);
    if (shown) return shown.kind === 'own' ? { kind: 'own' } : { kind: 'auto', billing: true };
  }
  return view && onlyPlans(view) ? { kind: 'auto', billing: true } : null;
}
setBillingPlans((target) => billingPlans(useCloud.getState().view, target));

/** A plan was bought on the Plans screen: it opened on plans to buy, and the account now has one to change. */
export const plansBought = (buying: boolean, shown: PlansShown | null): boolean => buying && (shown?.kind === 'own' || shown?.kind === 'team');

/**
 * The Plans screen gives way to Billing: none can be picked (a payment to fix), or the plan just bought there shows on
 * the account and Billing is what was asked for (`onBilling`: its page is under the screen).
 */
export function plansToBilling(view: CloudAccountView | null, target: PlansTarget, onBilling: boolean, now = Date.now()): boolean {
  const shown = plansFor(view, target, now);
  return !shown || (target.kind === 'auto' && shown.kind === 'own' && (!!target.billing || onBilling));
}
