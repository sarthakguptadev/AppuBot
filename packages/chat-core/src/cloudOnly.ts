/**
 * "Only in the cloud" (2026-11-15, the owner's ask: "User should be able to disable laptop use and use only cloud"):
 * someone with an AppuBot computer they can work on, and this Mac or PC, may stop using this one for bots. The truth is
 * this computer's `settings.cloudOnly`; these pure rules say when it shows, when it holds and what follows from it, for
 * the Mac's core (its routines and Telegram bots stop) and its window (the switchers, where a launch lands) alike.
 *
 * The one rule against locking anyone out: the choice is in effect only while a cloud computer can work. Signed out, a
 * plan ended, on hold, kept-until, suspended, a team left or sold out, and this computer is a place bots work again by
 * itself, with nothing to undo; the choice stays saved and holds again once a cloud computer can work. Settings ›
 * Account always shows it while it is on, so it can be turned off from either computer.
 *
 * The account's phase (`cloudPhase`, `hasComputer`, `canWork`, `teamAsView`) lives here too, so the core reads a
 * computer as the window does; the desktop's `features/cloud/cloudView.ts` re-exports it.
 */
import type { CloudAccountView, CloudServerSpecs, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import { computerOfSlot, computerSlot, serverOfSlot, serverSlot } from './cloudCache';
import { computerDisplayName } from './cloud';
import { t } from './i18n';

export type CloudPhase =
  /** this Mac's AppuBot predates the cloud (`unknown_method`), or its status hasn't been read yet */
  | 'unknown'
  | 'signed-out'
  /** signed in, no subscription yet: what you get + a plan to pick */
  | 'no-plan'
  /** signed in, no plan, and sign-ups are closed */
  | 'sold-out'
  | 'provisioning' | 'running' | 'asleep' | 'waking' | 'stopped'
  /** the renewal failed: past due (still running, grace) */
  | 'past-due'
  /** the grace ended: stopped, data kept */
  | 'on-hold'
  /** the user asked to end it at the period's end: still running until then */
  | 'ending'
  | 'export-only' | 'suspended' | 'failed' | 'deleted';

/** One phase for the whole account: the computer's state first where it says more than the subscription. */
export function cloudPhase(v: CloudAccountView | null | undefined, now = Date.now()): CloudPhase {
  if (!v) return 'unknown';
  if (!v.signedIn) return 'signed-out';
  const a = v.account;
  const c = v.computer;
  const state = c?.state ?? 'none';
  if (state === 'none' || !a?.subscription) {
    if (state === 'provisioning') return 'provisioning';
    if (a?.status === 'ended' || a?.status === 'deleted') return a.exportUntil && a.exportUntil > now ? 'export-only' : 'no-plan';
    return a && !a.signupsOpen ? 'sold-out' : 'no-plan';
  }
  switch (state) {
    case 'on-hold': case 'export-only': case 'suspended': case 'failed': case 'deleted': case 'provisioning':
      return state;
    default: break;
  }
  if (a.subscription.status === 'past_due') return 'past-due';
  if (a.subscription.status === 'on_hold') return 'on-hold';
  if (a.subscription.cancelAtPeriodEnd) return 'ending';
  return state; // running / asleep / waking / stopped
}

/** The computer exists (paid for and set up, in any state but gone): the switcher shows. */
export function hasComputer(v: CloudAccountView | null | undefined): boolean {
  const p = cloudPhase(v);
  return !!v?.computer?.computer && !['unknown', 'signed-out', 'no-plan', 'sold-out', 'provisioning', 'deleted', 'failed'].includes(p);
}

/** Chats on the cloud can run (it may be asleep: a message wakes it). */
export function canWork(p: CloudPhase): boolean {
  return p === 'running' || p === 'asleep' || p === 'waking' || p === 'stopped' || p === 'past-due' || p === 'ending';
}

/** A team as an account view, so `cloudPhase` and the rest read its computer and plan as they read the person's own. */
export function teamAsView(v: CloudAccountView, t: CloudTeamView): CloudAccountView {
  const team = t.team;
  return {
    signedIn: true, paired: t.paired,
    account: {
      id: team.id, email: v.account?.email ?? 'team@appubot.com', createdAt: 0, signupsOpen: true,
      ...(team.status ? { status: team.status } : {}), ...(team.plan ? { plan: team.plan } : {}), ...(team.interval ? { interval: team.interval } : {}),
      ...(team.subscription ? { subscription: team.subscription } : {}),
    },
    ...(t.computer ? { computer: t.computer } : {}),
    ...(v.catalog ? { catalog: v.catalog } : {}),
  };
}

/**
 * The person's computers beyond their first that this app knows how to show: the ones AppuBot hosts (`kind` cloud).
 * An entry of a kind added later is left out of every list. None where the account lists none (`computers` absent).
 */
export function extraComputers(v: CloudAccountView | null | undefined): CloudWorkspaceView[] {
  return v?.signedIn ? (v.computers ?? []).filter((c) => c.kind === 'cloud') : [];
}

/**
 * What the person's first cloud computer is called: "Sarthak’s Cloud Computer" from their account's name; where the
 * account lists more computers (`computers`), the name it was given (a rename lands on its host name).
 */
export function firstComputerName(v: CloudAccountView | null | undefined): string {
  const given = v?.computers ? v.computer?.computer?.hostName?.trim() : undefined;
  // set up before the person had a name, it was called "My Cloud Computer": that isn't a name it was given
  return given && given !== computerDisplayName({ person: null }) ? given : computerDisplayName({ person: v?.account?.name });
}

/**
 * The person's own servers (`kind` server: a machine of theirs running AppuBot, reached through AppuBot Connect), in
 * the account's order. None where the account lists none, and none while servers are switched off (no `servers` in
 * the read: an entry listed then is left out, as before).
 */
export function ownServers(v: CloudAccountView | null | undefined): CloudWorkspaceView[] {
  return v?.signedIn && v.servers ? (v.computers ?? []).filter((c) => c.kind === 'server') : [];
}

/** The server a slot names, as the account lists it (null: not a server, or not listed). */
export function serverOf(v: CloudAccountView | null | undefined, slot?: string | null): CloudWorkspaceView | null {
  const id = serverOfSlot(slot);
  return id ? ownServers(v).find((c) => c.id === id) ?? null : null;
}

/**
 * A server as the apps show it: `paused` while the person's plans have no place for it (or support paused it): no
 * turns, routines or new devices until one returns; `offline` when it has not been heard from in the last few
 * minutes; else `online`.
 */
export type ServerState = 'online' | 'offline' | 'paused';
export function serverState(s: Pick<CloudWorkspaceView, 'status' | 'computer' | 'server'>): ServerState {
  if (s.status === 'on_hold' || s.status === 'suspended' || s.computer?.state === 'on-hold' || s.computer?.state === 'suspended') return 'paused';
  return s.server?.online ? 'online' : 'offline';
}

/**
 * Own servers on the person's plans: `show` where the account says how many places there are (`servers`, absent while
 * servers are switched off), `free` when one is left (no paid plan includes none).
 */
export function serverPlaces(v: CloudAccountView | null | undefined): { show: boolean; free: boolean; slots: number; used: number } {
  const p = v?.signedIn ? v.servers : undefined;
  if (!p) return { show: false, free: false, slots: 0, used: 0 };
  return { show: true, free: p.used < p.slots, slots: p.slots, used: p.used };
}

/** A server's machine in one line: "4 vCPU · 8 GB · 80 GB" (memory in whole GB). */
export function serverSpecsText(s: CloudServerSpecs): string {
  return t('shared.server.specs', { cpu: s.cpu, memory: Math.max(1, Math.round(s.memoryMb / 1024)), disk: s.diskGb });
}

/** How many computers a person may hold beside their first. The backend's own count decides; the apps only stop offering one it would refuse. */
export const EXTRA_COMPUTERS_MAX = 5;

/**
 * Whether one more computer can be offered to this person: the account lists `computers` (the backend sells them
 * here), their own plan is live (not on hold, paused or ended: the backend refuses those), and they hold fewer than
 * the most allowed (`refusedAt`: the count at which the backend last said they hold the most, when it is lower).
 */
export function mayAddComputer(v: CloudAccountView | null | undefined, refusedAt?: number | null): boolean {
  if (!v?.signedIn || !v.computers) return false;
  const status = v.account?.status;
  if (status !== 'active' && status !== 'past_due' && status !== 'cancelling') return false;
  const held = heldComputers(v);
  return held < EXTRA_COMPUTERS_MAX && (refusedAt == null || held < refusedAt);
}

/** how many of the person's computers beyond their first hold a place: paid for, owed for, or paused */
export function heldComputers(v: CloudAccountView | null | undefined): number {
  return extraComputers(v).filter((c) => c.status === 'active' || c.status === 'past_due' || c.status === 'cancelling' || c.status === 'on_hold' || c.status === 'suspended').length;
}

/** One more computer of the person's own as an account view, so `cloudPhase` and the rest read its plan and state as they read their first one's. */
export function computerAsView(v: CloudAccountView, c: CloudWorkspaceView): CloudAccountView {
  return {
    signedIn: true, paired: c.paired,
    account: {
      id: c.id, email: v.account?.email ?? 'computer@appubot.com', createdAt: 0, signupsOpen: true,
      ...(c.status ? { status: c.status } : {}), ...(c.plan ? { plan: c.plan } : {}), ...(c.interval ? { interval: c.interval } : {}),
      ...(c.subscription ? { subscription: c.subscription } : {}),
    },
    ...(c.computer ? { computer: c.computer } : {}),
    ...(v.catalog ? { catalog: v.catalog } : {}),
  };
}

/**
 * The account as one of its cloud computers reads (`slot`, cloudCache.ts `computerSlot`): a team's by its id, one
 * more computer of the person's own by its slot (a server's: no plan, no hosted computer); with no slot, or one the
 * account doesn't list, the account itself.
 */
export function viewOfSlot<V extends CloudAccountView | null | undefined>(v: V, slot?: string | null): CloudAccountView | V {
  if (!v || !slot) return v;
  // a server has no plan or hosted computer of its own to read: a view with neither, never the account's first computer
  if (serverOfSlot(slot)) return { signedIn: v.signedIn, paired: !!serverOf(v, slot)?.paired };
  const computer = computerOfSlot(slot);
  if (computer) {
    const c = extraComputers(v).find((x) => x.id === computer);
    return c ? computerAsView(v, c) : v;
  }
  const t = v.teams?.find((x) => x.team.id === slot);
  return t ? teamAsView(v, t) : v;
}

/* ------------------------------------------------------------------ the choice */

/**
 * An AppuBot computer: the person's own first one (no team), a team's, or one more of the person's own (its slot,
 * `c:<id>`, in `team`: cloudCache.ts `computerSlot`).
 */
export interface CloudSpot { team?: string }

/** The AppuBot computers the person can work on now (set up, and not on hold, ended or suspended), their own first. */
export function workingClouds(v: CloudAccountView | null | undefined): CloudSpot[] {
  if (!v?.signedIn) return [];
  const out: CloudSpot[] = [];
  if (hasComputer(v) && canWork(cloudPhase(v))) out.push({});
  for (const c of extraComputers(v)) {
    const cv = computerAsView(v, c);
    if (hasComputer(cv) && canWork(cloudPhase(cv))) out.push({ team: computerSlot(c.id) });
  }
  for (const t of v.teams ?? []) {
    const tv = teamAsView(v, t);
    if (hasComputer(tv) && canWork(cloudPhase(tv))) out.push({ team: t.team.id });
  }
  return out;
}

export interface CloudOnlyState {
  /** this computer's `settings.cloudOnly` */
  chosen: boolean;
  /** this computer is an AppuBot computer itself: the choice is a Mac's or PC's, never the cloud's */
  cloud?: boolean;
  /** the cloud computers the person can work on now (`workingClouds`) */
  usable: readonly CloudSpot[];
}

/** Settings shows the choice: there is a cloud computer to work on, or the choice is on (so it can always be turned off). */
export function cloudOnlyOffered(s: CloudOnlyState): boolean {
  return !s.cloud && (s.usable.length > 0 || s.chosen);
}

/** The choice holds: chosen here, and a cloud computer can work. Otherwise this computer works as before. */
export function cloudOnlyInEffect(s: CloudOnlyState): boolean {
  return !s.cloud && s.chosen && s.usable.length > 0;
}

/**
 * Whether the computer switchers list this computer. Always while it is on screen or the choice doesn't hold; hidden
 * while it holds, unless the cloud computer on screen has been out of reach for a while (`late`: the same 30 s the app
 * keeps quiet about a connection), so this computer is never a dead end.
 */
export function listsThisComputer(o: { inEffect: boolean; onThis: boolean; late: boolean }): boolean {
  return !o.inEffect || o.onThis || o.late;
}

/** The computer kept as the one used last (`local`, `cloud`, `cloud:<team>`, `server:<id>`, desktop `appubot:lastComputer`): a cloud one or a server (its slot), else null. */
export function savedCloudComputer(saved: string | null | undefined): CloudSpot | null {
  if (saved === 'cloud') return {};
  if (saved?.startsWith('server:') && saved.length > 7) return { team: serverSlot(saved.slice(7)) };
  if (saved?.startsWith('cloud:') && saved.length > 6) return { team: saved.slice(6) };
  return null;
}

const sameSpot = (a: CloudSpot, b: CloudSpot) => (a.team ?? '') === (b.team ?? '');

/**
 * Where the window opens at launch: on a cloud computer whenever the person has one that can work, whichever computer
 * was on screen last (the owner's call, 2026-11-17: "ensure cloud opens always first if user has"). The cloud computer
 * used last if it still can; else the first that can (the person's own before a team's). Null, with none: this
 * computer. "Only in the cloud" no longer changes this; it still takes this computer out of the switcher.
 */
export function launchComputer(saved: string | null | undefined, s: CloudOnlyState): CloudSpot | null {
  const last = savedCloudComputer(saved);
  if (last && s.usable.some((u) => sameSpot(u, last))) return last;
  return s.usable[0] ?? null;
}
