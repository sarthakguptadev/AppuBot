/**
 * What the menu under the computer's name (the sidebar's top strip, ComputerName.tsx) offers for the computer on
 * screen, each row only where it applies and has somewhere to go today: Rename for a team's computer the person
 * manages (the team's own rename), Plan for a cloud computer with its plan's name beside it (its card in Billing).
 * Devices and Settings are every computer's: Settings shows the pages of the computer on screen.
 */
import type { CloudAccountView, CloudTeamView } from '@appubot/protocol';
import { hasPersonalPlan, planName } from '../../features/cloud/cloudView';
import type { ComputerEntry } from '../../features/cloud/computers';
import { planCardTarget } from '../../features/settings/nav';

export interface ComputerMenuRows {
  /** the team whose name Rename changes; null where the computer has no name to change here */
  rename: CloudTeamView | null;
  /** the plan a cloud computer runs on ("Pro", "Team"; '' before one) and its card in Billing; null for this Mac */
  plan: { name: string; target: string } | null;
}

export function computerMenuRows(c: Pick<ComputerEntry, 'kind' | 'team'>, view: CloudAccountView | null | undefined): ComputerMenuRows {
  if (c.kind !== 'cloud' || !view?.signedIn) return { rename: null, plan: null };
  if (c.team) {
    const entry = view.teams?.find((t) => t.team.id === c.team);
    if (!entry) return { rename: null, plan: null };
    return {
      rename: entry.team.canManage ? entry : null,
      plan: { name: entry.team.plan ? planName(view, entry.team.plan) : '', target: planCardTarget(c.team) },
    };
  }
  const sub = view.account?.subscription;
  // Billing draws the person's own card only for a plan of their own
  if (!sub || !hasPersonalPlan(view)) return { rename: null, plan: null };
  return { rename: null, plan: { name: view.computer?.plan?.name ?? planName(view, sub.plan), target: planCardTarget() } };
}
