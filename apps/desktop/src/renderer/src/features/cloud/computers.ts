import type { CloudAccountView } from '@appubot/protocol';
import { onBrain, computerNameSteps, computerOfSlot, computerSlot, ownServers, serverPlaces, serverSignal, serverSlot, serverState, type ServerCheck, type ServerSignal, type ServerState } from '@appubot/chat-core';
import { ui } from '../../lib/store';
import { IS_WEB } from '../../lib/platform';
import { paywallStart } from './cloudAccount';
import { switchComputer } from './cloudClient';
import { cloudPhase, cloudTargets, computerAsView, extraComputers, hasPersonalPlan, mayAddComputer, ownComputerName, type CloudTarget } from './cloudView';
import { CLOUD_ITSELF } from './names';

/**
 * A computer the app can switch to: this Mac, the person's own cloud computer, each more of their own (where the
 * account lists them: `team` is its slot, `c:<id>`, and its key `cloud:c:<id>`), a team's shared one. `warn`: on hold
 * or suspended (its cloud turns amber); `pending`: the person's own, still being set up (listed, can't be picked).
 * `short`: its name where there is little room (the sidebar's top strip): "This Mac", "Cloud", a team's bare name.
 * `needs`: off screen with a bot waiting for the person there (features/cloud/attention.ts). `server`: one of the
 * person's own servers (where the account lists them: `team` is its slot, `s:<id>`, its key `server:<id>`), with its
 * state: paused it turns amber as a cloud computer on hold does, offline its icon dims; `signal`, its dot (chat-core
 * `serverSignal`: online, slow or offline; none while paused); `unread`, off screen, how many of its chats have a reply
 * not seen.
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
  server?: ServerState;
  signal?: ServerSignal | null;
  unread?: number;
}

export interface ComputerList {
  computers: ComputerEntry[];
  /** no plan of their own: the list ends with Add a cloud computer (Billing's plan cards, Personal) */
  canAdd: boolean;
  /** a live plan of their own, where the account sells more computers and they may hold one more: the list ends with Add a computer (its dialog) */
  canAddMore: boolean;
}

/**
 * Every computer to switch between, in the rail's order: this Mac by its own name (left out where `listsMac` says
 * so: the web app, a browser having no bots), the person's own cloud computer (greyed while it's being set up), each more
 * of their own in the account's order, each team's shared one. The one on screen is `current`. The sidebar's rail and
 * Home both draw this list.
 */
export function computerList({ view, supported, computer, team, macName, macShort, listsMac, needs, addRefusedAt, checks, unread, now = Date.now() }: {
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
  /** how many more computers the person held when the backend last said that is the most (`useCloud`'s `addRefusedAt`) */
  addRefusedAt?: number | null;
  /** the apps' own checks of the person's servers, by server id (serverCheck.ts) */
  checks?: Readonly<Record<string, ServerCheck>>;
  /** by computer key, how many of its chats have a reply not seen (only servers show it) */
  unread?: Readonly<Record<string, number>>;
  now?: number;
}): ComputerList {
  const onCloud = computer === 'cloud';
  const targets = supported ? cloudTargets(view) : [];
  const own = targets.find((t) => !t.team);
  const extra = (t: CloudTarget): boolean => !!computerOfSlot(t.team);
  const ownPending = !own && supported !== false && hasPersonalPlan(view) && cloudPhase(view) === 'provisioning';
  const waits = (key: string, current: boolean): boolean => !current && !!needs?.[key];
  const cloudEntry = (t: CloudTarget): ComputerEntry => {
    const key = t.team ? `cloud:${t.team}` : 'cloud';
    const current = onCloud && t.team === team;
    return {
      key, kind: 'cloud', name: t.name, short: extra(t) ? t.name : t.team ? (t.teamName?.trim() || t.name) : cloudShortName(t.name), current, warn: t.warn, pending: false, needs: waits(key, current),
      ...(t.team ? { team: t.team, teamName: t.teamName ?? t.name } : {}),
    };
  };
  const ownName = ownComputerName(view);
  // each more computer of the person's own, in the account's order: one to switch to, or greyed while it is being set up
  const extras = (supported ? extraComputers(view) : []).flatMap((c): ComputerEntry[] => {
    const slot = computerSlot(c.id);
    const ready = targets.find((t) => t.team === slot);
    if (ready) return [cloudEntry(ready)];
    if (!view || cloudPhase(computerAsView(view, c)) !== 'provisioning') return [];
    return [{ key: `cloud:${slot}`, kind: 'cloud', team: slot, teamName: c.name, name: c.name, short: c.name, current: false, warn: false, pending: true, needs: false }];
  });
  const computers: ComputerEntry[] = [
    ...(listsMac ? [{ key: 'local', kind: 'local' as const, name: macName, short: macShort ?? macName, current: !onCloud, warn: false, pending: false, needs: waits('local', !onCloud) }] : []),
    ...(own ? [cloudEntry(own)] : []),
    ...(ownPending ? [{ key: 'cloud', kind: 'cloud' as const, name: ownName, short: cloudShortName(ownName), current: false, warn: false, pending: true, needs: false }] : []),
    ...extras,
    // the person's own servers, after their cloud computers and before the teams'
    ...(supported ? ownServers(view) : []).map((x): ComputerEntry => {
      const slot = serverSlot(x.id);
      const key = `server:${x.id}`;
      const current = onCloud && team === slot;
      const state = serverState(x);
      const signal = serverSignal(x, { now, ...(view?.readAt !== undefined ? { readAt: view.readAt } : {}), check: checks?.[x.id] ?? null });
      const count = current ? 0 : unread?.[key] ?? 0;
      return { key, kind: 'cloud', team: slot, teamName: x.name, name: x.name, short: x.name, current, warn: state === 'paused', pending: false, needs: waits(key, current), server: state, signal, ...(count ? { unread: count } : {}) };
    }),
    ...targets.filter((t) => !!t.team && !extra(t)).map(cloudEntry),
  ];
  return {
    computers,
    canAdd: supported !== false && !own && !ownPending && !hasPersonalPlan(view),
    // Add a computer: one more cloud computer may be added, or (where servers are offered) a server, for someone with a plan of their own
    canAddMore: !!supported && (mayAddComputer(view, addRefusedAt) || (serverPlaces(view).show && hasPersonalPlan(view))),
  };
}

/**
 * The web app where every bot listed runs in the cloud itself (and while the account isn't read yet): there is no
 * computer to tell apart, so the sidebar has no computers button and no bot has its computer's icon. With a server or a
 * computer of the person's own among them, both are there.
 */
export function hidesComputers(view: CloudAccountView | null | undefined, computers: readonly Pick<ComputerEntry, 'team'>[]): boolean {
  return IS_WEB && (!view || (onBrain(view) && computers.every((c) => onBrain(view, c.team))));
}

/**
 * What the sidebar's list shows bots of: every computer, but in the web app one place at a time: the server on
 * screen alone, else the cloud (the computers button switches between them).
 */
export function listedComputers(computers: readonly ComputerEntry[], onePlace = IS_WEB): ComputerEntry[] {
  if (!onePlace) return [...computers];
  const server = computers.find((c) => c.current && c.server);
  return server ? [server] : computers.filter((c) => !c.server);
}

/**
 * The places the web app's computers button switches between: the cloud as one row (a team whose bots run in the
 * cloud itself is in its list), then the rest.
 */
export function places(view: CloudAccountView | null | undefined, computers: readonly ComputerEntry[]): ComputerEntry[] {
  const inCloud = computers.filter((c) => !c.server && onBrain(view, c.team));
  const cloud = inCloud.find((c) => !c.team) ?? inCloud[0];
  return computers.filter((c) => c === cloud || !inCloud.includes(c)).map((c) => (c === cloud ? { ...c, current: inCloud.some((x) => x.current), needs: inCloud.some((x) => x.needs) } : c));
}

/** The person's own cloud in one word ("Sarthak’s Cloud Computer", "AppuBot Cloud" → "Cloud": chat-core `computerNameSteps`). */
function cloudShortName(name: string): string {
  if (name === CLOUD_ITSELF) return 'Cloud';
  return computerNameSteps(name).at(-1) ?? name;
}

/** Puts `c` on screen: the one switch every picker goes through (cloudClient `switchComputer`). */
export function pickComputer(c: Pick<ComputerEntry, 'kind' | 'team' | 'pending'>): Promise<void> {
  if (c.pending) return Promise.resolve();
  return switchComputer(c.kind, c.kind === 'cloud' ? c.team : undefined);
}

/** Add a computer, for someone with a plan of their own where more are sold: its dialog (features/billing/AddComputer.tsx). */
export function addComputer(): void {
  ui.openModal({ kind: 'add-computer' });
}

/** Add a cloud computer: the Plans screen, on Personal. */
export function addCloudComputer(): void {
  paywallStart.kind = 'personal';
  ui.openPlans();
}
