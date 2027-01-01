/**
 * The account's phase (`cloudPhase`, `hasComputer`, `canWork`, `teamAsView`) and the AppuBot computers the person can
 * work on, read the same way by the Mac's core and its window; the desktop's `features/cloud/cloudView.ts` re-exports
 * it.
 */
import type { CloudAccountView, CloudComputerState, CloudServerSpecs, CloudSubscription, CloudTeamView, CloudWorkspaceView } from '@appubot/protocol';
import { computerOfSlot, computerSlot, serverOfSlot, serverSlot } from './cloudCache';
import { computerDisplayName, shapeText } from './cloud';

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
    // a plan with no computer: its bots run in the cloud itself, or its payment stopped them
    if (a?.subscription && a.status === 'suspended') return 'suspended';
    const plan = a?.subscription && planPhase(a.subscription);
    if (plan || (a?.subscription && v.brain === true)) return plan || 'running';
    return a && !a.signupsOpen ? 'sold-out' : 'no-plan';
  }
  switch (state) {
    case 'on-hold': case 'export-only': case 'suspended': case 'failed': case 'deleted': case 'provisioning':
      return state;
    default: break;
  }
  return planPhase(a.subscription) ?? state; // running / asleep / waking / stopped
}

/** what the plan itself says that a computer's state doesn't: a payment that failed, or an end the person asked for */
function planPhase(s: CloudSubscription): CloudPhase | null {
  if (s.status === 'past_due') return 'past-due';
  if (s.status === 'on_hold') return 'on-hold';
  return s.cancelAtPeriodEnd ? 'ending' : null;
}

/**
 * The person's own cloud stopped by its plan (a payment on hold, or the plan over and its days to come back not up)
 * where no computer stands behind it: its bots are kept, and nothing answers for them until it is paid. Null: it isn't.
 */
export function planPaused(v: Pick<CloudAccountView, 'signedIn' | 'paired' | 'account' | 'computer'> | null | undefined, now = Date.now()): 'on-hold' | 'export-only' | null {
  if (!v?.signedIn || (v.computer?.state ?? 'none') !== 'none') return null;
  const p = cloudPhase(v, now);
  return p === 'on-hold' || p === 'export-only' ? p : null;
}

/**
 * `planPaused`, and the person's own computer stopped for a payment on hold too: whichever way their cloud runs, its bots
 * are kept and it opens to say so. Null: it isn't.
 */
export function ownCloudPaused(v: CloudAccountView | null | undefined, now = Date.now()): 'on-hold' | 'export-only' | null {
  return planPaused(v, now) ?? (v?.brain !== true && hasComputer(v) && cloudPhase(v, now) === 'on-hold' ? 'on-hold' : null);
}

/** The person's own plan waits for a payment that failed: its billing page may be where it is paid. */
export function owesPayment(v: Pick<CloudAccountView, 'account'> | null | undefined): boolean {
  const s = v?.account?.subscription?.status;
  return s === 'past_due' || s === 'on_hold';
}

/** A plan with no computer behind it (its bots start computers as they need them): what it gives is the plan's to say. */
export function planAlone(v: CloudAccountView | null | undefined): boolean {
  return !!v?.signedIn && !!v.account?.subscription && (v.brain === true || (v.computer?.state ?? 'none') === 'none');
}

/** The person's own cloud's state as its saved chats are judged by (`lostCloudCaches`): with no computer, its plan keeps it. */
export function ownCloudState(v: CloudAccountView): CloudComputerState | null {
  return v.brain === true || planPaused(v) ? 'running' : v.computer?.state ?? null;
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
    ...(t.brain ? { brain: true } : {}),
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

/** A server's machine in one line, as every computer's: "8 GB RAM · 4 vCPU · 80 GB disk" (memory in whole GB). */
export function serverSpecsText(s: CloudServerSpecs): string {
  return shapeText({ cpu: s.cpu, memory: Math.max(1, Math.round(s.memoryMb / 1024)), disk: s.diskGb });
}

/** How many computers a person may hold beside their first. The backend's own count decides; the apps only stop offering one it would refuse. */
export const EXTRA_COMPUTERS_MAX = 5;

/**
 * Whether one more computer can be offered to this person: the account lists `computers` (the backend sells them
 * here), their own plan is live (not on hold, paused or ended: the backend refuses those), and they hold fewer than
 * the most allowed (`refusedAt`: the count at which the backend last said they hold the most, when it is lower). Not
 * where the plan itself starts computers for its bots (`brain`): how many at once is the plan's.
 */
export function mayAddComputer(v: CloudAccountView | null | undefined, refusedAt?: number | null): boolean {
  if (!v?.signedIn || !v.computers || v.brain === true) return false;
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

/**
 * Whether a cloud's bots run in the cloud itself, with no computer of its own to pair with or wake: the person's own
 * (no `slot`; paused by its plan too, so it opens to say so), or a shared plan's or team's by its id.
 */
export function onBrain(v: CloudAccountView | null | undefined, slot?: string | null): boolean {
  if (!v?.signedIn) return false;
  if (!slot) return (v.brain === true && v.brainWire === true) || !!planPaused(v);
  return v.teams?.find((t) => t.team.id === slot)?.brain === true;
}

/** Whether the person has a plan of their own that runs their cloud (not ended, nor on hold). */
export function ownPlanWorks(v: CloudAccountView | null | undefined): boolean {
  const a = v?.account;
  return !!a?.subscription && a.subscription.status !== 'on_hold' && a.status !== 'ended' && a.status !== 'deleted';
}

/* ------------------------------------------------------------------ the computers that can work */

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
    if (t.brain || (hasComputer(tv) && canWork(cloudPhase(tv)))) out.push({ team: t.team.id });
  }
  return out;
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
 * computer. `usable`: the cloud computers the person can work on now (`workingClouds`).
 */
export function launchComputer(saved: string | null | undefined, usable: readonly CloudSpot[]): CloudSpot | null {
  const last = savedCloudComputer(saved);
  if (last && usable.some((u) => sameSpot(u, last))) return last;
  return usable[0] ?? null;
}

/**
 * `launchComputer` for an account whose cloud may be its brain. `wire`: its own answers as a gateway now; `web`: the web
 * app, which always opens on a cloud. The person's own comes before one shared with them, as their computer did, unless
 * the shared one was used last or they have no plan of their own. Their computer on hold, already paired with this app,
 * opens where nothing else can work, on what was saved of it: in the web app, or where it was used last. In the desktop
 * app one of today's computers left behind by an account on the new cloud is no place to open: their cloud is.
 */
export function launchCloud(v: CloudAccountView | null | undefined, saved: string | null | undefined, o: { web: boolean; wire: boolean }): CloudSpot | null {
  const target = launchComputer(saved, workingClouds(v).filter((u) => u.team || o.web || v?.brain !== true));
  if (target?.team && onBrain(v, target.team)) {
    const own = v?.brain === true && savedCloudComputer(saved)?.team !== target.team && (saved === 'cloud' || ownPlanWorks(v));
    // their own still being asked: this computer meanwhile, never someone else's
    return !own ? target : o.wire ? {} : null;
  }
  const opens = o.web || saved === 'cloud';
  if (o.wire && opens) return {};
  return target ?? (opens && v?.paired && ownCloudPaused(v) ? {} : null);
}
