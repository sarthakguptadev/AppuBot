import type { CloudAccountView } from '@appubot/protocol';
import { computerNameSteps } from '@appubot/chat-core';
import { ui } from '../../lib/store';
import { BILLING_PLANS_TITLE, settingAnchorId } from '../settings/nav';
import { paywallStart } from './cloudAccount';
import { switchComputer } from './cloudClient';
import { cloudPhase, cloudTargets, hasPersonalPlan, ownComputerName, type CloudTarget } from './cloudView';

/**
 * A computer the app can switch to: this Mac, the person's own cloud computer, a team's shared one. `warn`: on hold
 * or suspended (its cloud turns amber); `pending`: the person's own, still being set up (listed, can't be picked).
 * `short`: its name where there is little room (the sidebar's top strip): "This Mac", "Cloud", a team's bare name.
 * `needs`: off screen with a bot waiting for the person there (features/cloud/attention.ts).
 */
export interface ComputerEntry {
  key: string;
  kind: 'local' | 'cloud';
  team?: string;
  teamName?: string;
  name: string;
  short: string;
  current: boolean;
  warn: boolean;
  pending: boolean;
  needs: boolean;
}

export interface ComputerList {
  computers: ComputerEntry[];
  /** no plan of their own: the list ends with Add a cloud computer (Billing's plan cards, Personal) */
  canAdd: boolean;
}

/**
 * Every computer to switch between, in the rail's order: this Mac by its own name (left out while "Only in the
 * cloud" holds, `listsMac`), the person's own cloud computer (greyed while it's being set up), each team's shared one.
 * The one on screen is `current`. The sidebar's rail and Home both draw this list.
 */
export function computerList({ view, supported, computer, team, macName, macShort, listsMac, needs }: {
  view: CloudAccountView | null | undefined;
  supported: boolean | null | undefined;
  computer: 'local' | 'cloud';
  team: string | undefined;
  macName: string;
  /** "This Mac", "This PC": this computer where its own name has no room (its name without one) */
  macShort?: string;
  listsMac: boolean;
  /** the keys of the computers a bot is waiting for the person on */
  needs?: Readonly<Record<string, unknown>>;
}): ComputerList {
  const onCloud = computer === 'cloud';
  const targets = supported ? cloudTargets(view) : [];
  const own = targets.find((t) => !t.team);
  const ownPending = !own && supported !== false && hasPersonalPlan(view) && cloudPhase(view) === 'provisioning';
  const waits = (key: string, current: boolean): boolean => !current && !!needs?.[key];
  const cloudEntry = (t: CloudTarget): ComputerEntry => {
    const key = t.team ? `cloud:${t.team}` : 'cloud';
    const current = onCloud && t.team === team;
    return {
      key, kind: 'cloud', name: t.name, short: t.team ? (t.teamName?.trim() || t.name) : cloudShortName(t.name), current, warn: t.warn, pending: false, needs: waits(key, current),
      ...(t.team ? { team: t.team, teamName: t.teamName ?? t.name } : {}),
    };
  };
  const ownName = ownComputerName(view);
  const computers: ComputerEntry[] = [
    ...(listsMac ? [{ key: 'local', kind: 'local' as const, name: macName, short: macShort ?? macName, current: !onCloud, warn: false, pending: false, needs: waits('local', !onCloud) }] : []),
    ...(own ? [cloudEntry(own)] : []),
    ...(ownPending ? [{ key: 'cloud', kind: 'cloud' as const, name: ownName, short: cloudShortName(ownName), current: false, warn: false, pending: true, needs: false }] : []),
    ...targets.filter((t) => !!t.team).map(cloudEntry),
  ];
  return { computers, canAdd: supported !== false && !own && !ownPending && !hasPersonalPlan(view) };
}

/** The person's own cloud computer in one word ("Sarthak’s Cloud Computer" → "Cloud": chat-core `computerNameSteps`). */
function cloudShortName(name: string): string {
  return computerNameSteps(name).at(-1) ?? name;
}

/** Puts `c` on screen: the one switch every picker goes through (cloudClient `switchComputer`). */
export function pickComputer(c: Pick<ComputerEntry, 'kind' | 'team' | 'pending'>): void {
  if (c.pending) return;
  void switchComputer(c.kind, c.kind === 'cloud' ? c.team : undefined);
}

/** Add a cloud computer: Billing's plan cards, on Personal. */
export function addCloudComputer(): void {
  paywallStart.kind = 'personal';
  ui.openBilling(settingAnchorId(BILLING_PLANS_TITLE));
}
