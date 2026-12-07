/**
 * What the menu on a computer in the sidebar's filter (a right-click, ComputerFilter.tsx) offers for that
 * computer, each row only where it applies and has somewhere to go today: Rename for a team's computer the person
 * manages (the team's own rename), Plan for a cloud computer with its plan's name beside it (its card in Billing).
 * Devices and Settings are every computer's: Settings shows the pages of the computer on screen (the filter puts it there first). Where the account
 * lists more computers of the person's own, their cloud computers get Rename too (the computer's own name) and, while
 * one more may be added, Add a computer. One of the person's own servers: Rename, Devices and Settings (Settings ›
 * Account, where its version and Remove are), with no plan of its own.
 */
import type { CloudAccountView, CloudTeamView } from '@appubot/protocol';
import { computerOfSlot, serverOf, serverOfSlot } from '@appubot/chat-core';
import { extraComputers, hasComputer, hasPersonalPlan, mayAddComputer, ownComputerName, planName } from '../../features/cloud/cloudView';
import type { ComputerEntry } from '../../features/cloud/computers';
import { planCardTarget } from '../../features/settings/nav';

export interface ComputerMenuRows {
  /** the team whose name Rename changes; null where the computer has no name to change here */
  rename: CloudTeamView | null;
  /** the plan a cloud computer runs on ("Pro", "Team"; '' before one) and its card in Billing; null for this Mac */
  plan: { name: string; target: string } | null;
  /**
   * One of the person's own cloud computers whose name Rename changes, where the account lists more computers: their
   * first by the account's id, one more by its own (absent elsewhere).
   */
  renameComputer?: { id: string; name: string };
  /** one more computer can be added (the menu's last row; absent elsewhere) */
  add?: true;
  /** the Settings page its Settings row opens (absent: General) */
  settings?: 'account';
}

export function computerMenuRows(c: Pick<ComputerEntry, 'kind' | 'team'>, view: CloudAccountView | null | undefined, addRefusedAt?: number | null): ComputerMenuRows {
  if (c.kind !== 'cloud' || !view?.signedIn) return { rename: null, plan: null };
  const add = mayAddComputer(view, addRefusedAt) ? { add: true as const } : {};
  if (serverOfSlot(c.team)) {
    const entry = serverOf(view, c.team);
    return entry ? { rename: null, plan: null, renameComputer: { id: entry.id, name: entry.name }, settings: 'account' } : { rename: null, plan: null };
  }
  const extra = computerOfSlot(c.team);
  if (extra) {
    const entry = extraComputers(view).find((x) => x.id === extra);
    if (!entry) return { rename: null, plan: null };
    const plan = entry.computer?.plan?.name ?? (entry.plan ? planName(view, entry.plan) : '');
    return { rename: null, plan: entry.subscription || entry.plan ? { name: plan, target: planCardTarget(c.team) } : null, renameComputer: { id: entry.id, name: entry.name }, ...add };
  }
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
  // its name is the account's to change only where the account lists more computers (the backend's rename route is there)
  const renameComputer = view.computers && view.account?.id && hasComputer(view) ? { renameComputer: { id: view.account.id, name: ownComputerName(view) } } : {};
  if (!sub || !hasPersonalPlan(view)) return { rename: null, plan: null, ...renameComputer };
  return { rename: null, plan: { name: view.computer?.plan?.name ?? planName(view, sub.plan), target: planCardTarget() }, ...renameComputer, ...add };
}
