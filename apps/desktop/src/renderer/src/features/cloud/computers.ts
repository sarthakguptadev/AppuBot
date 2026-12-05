import type { CloudAccountView } from '@appubot/protocol';
import { ui } from '../../lib/store';
import { BILLING_PLANS_TITLE, settingAnchorId } from '../settings/nav';
import { paywallStart } from './cloudAccount';
import { switchComputer } from './cloudClient';
import { cloudPhase, cloudTargets, hasPersonalPlan, ownComputerName, type CloudTarget } from './cloudView';

/**
 * A computer the app can switch to: this Mac, the person's own cloud computer, a team's shared one. `warn`: on hold
 * or suspended (its cloud turns amber); `pending`: the person's own, still being set up (listed, can't be picked).
 */
export interface ComputerEntry {
  key: string;
  kind: 'local' | 'cloud';
  team?: string;
  teamName?: string;
  name: string;
  current: boolean;
  warn: boolean;
  pending: boolean;
}

export interface ComputerList {
  computers: ComputerEntry[];
  /** no plan of their own: the list ends with Add a cloud computer (Billing's plan cards, Personal) */
  canAdd: boolean;
}

/**
 * Every computer to switch between, in the switcher's order: this Mac by its own name (left out while "Only in the
 * cloud" holds, `listsMac`), the person's own cloud computer (greyed while it's being set up), each team's shared one.
 * The one on screen is `current`. The Settings switcher and the sidebar's rail both draw this list.
 */
export function computerList({ view, supported, computer, team, macName, listsMac }: {
  view: CloudAccountView | null | undefined;
  supported: boolean | null | undefined;
  computer: 'local' | 'cloud';
  team: string | undefined;
  macName: string;
  listsMac: boolean;
}): ComputerList {
  const onCloud = computer === 'cloud';
  const targets = supported ? cloudTargets(view) : [];
  const own = targets.find((t) => !t.team);
  const ownPending = !own && supported !== false && hasPersonalPlan(view) && cloudPhase(view) === 'provisioning';
  const cloudEntry = (t: CloudTarget): ComputerEntry => ({
    key: t.team ? `cloud:${t.team}` : 'cloud', kind: 'cloud', name: t.name, current: onCloud && t.team === team, warn: t.warn, pending: false,
    ...(t.team ? { team: t.team, teamName: t.teamName ?? t.name } : {}),
  });
  const computers: ComputerEntry[] = [
    ...(listsMac ? [{ key: 'local', kind: 'local' as const, name: macName, current: !onCloud, warn: false, pending: false }] : []),
    ...(own ? [cloudEntry(own)] : []),
    ...(ownPending ? [{ key: 'cloud', kind: 'cloud' as const, name: ownComputerName(view), current: false, warn: false, pending: true }] : []),
    ...targets.filter((t) => !!t.team).map(cloudEntry),
  ];
  return { computers, canAdd: supported !== false && !own && !ownPending && !hasPersonalPlan(view) };
}

/** Puts `c` on screen: the one switch every picker goes through (cloudClient `switchComputer`). */
export function pickComputer(c: Pick<ComputerEntry, 'kind' | 'team' | 'pending'>): void {
  if (c.pending) return;
  void switchComputer(c.kind, c.kind === 'cloud' ? c.team : undefined);
}

/** Add a cloud computer: Billing's plan cards, on Personal. */
export function addCloudComputer(): void {
  paywallStart.kind = 'personal';
  ui.openSettings('billing', settingAnchorId(BILLING_PLANS_TITLE));
}
