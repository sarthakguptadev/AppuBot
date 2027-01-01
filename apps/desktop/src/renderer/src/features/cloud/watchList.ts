/**
 * Every computer's bots live under All: while the sidebar lists every computer, each cloud computer or server that
 * isn't on screen and is awake gets a watch connection (protocol `WATCH_FEATURE`). It hears the list's events alone
 * and is never counted as someone using the computer, so a cloud computer still sleeps when it's idle; its events keep
 * that computer's list in the sidebar up to date (rosters.ts `followRoster`), as this Mac's own are.
 *
 * - At most WATCH_MAX at once, in the list's order; the rest keep their saved copy.
 * - Nothing is ever woken. A cloud computer is connected to only once an account read seconds old says it is running.
 *   The client never reconnects by itself (a drop, a timeout or a refusal closes the connection): after a drop the
 *   rules try again, REOPEN_MS apart and longer each time, each on a fresh read taken at least SETTLE_MS after the drop
 *   (a computer put to sleep drops its connections a moment before the backend says so). A read that says it went to
 *   sleep forgets the drop, so the next wake is followed at once. The Mac hears of a wake within seconds (its account's
 *   push, main's `cloudAccount` service), so a turn Telegram, a routine or the phone starts shows live. A server never
 *   sleeps: the account saying it's online is enough.
 * - While followed, it hears the person is at this Mac (`devices.presence`, as the computer on screen does), so their
 *   phones stay quiet; and a bot's pin or place goes through it (`watchCall`), on a computer that takes them
 *   (`WATCH_CALLS_FEATURE`).
 * - A cloud whose bots run in the cloud itself has no computer to wake or keep awake: it is followed over its own
 *   connection, which asks nothing and never says the person is there (that would start a free week).
 * - A computer that can't watch keeps its saved copy, so nothing holds it awake: a cloud image up to WATCHLESS_THROUGH
 *   is never connected to, and one whose hello doesn't name `watch` is closed at once and left alone until its image
 *   changes.
 * - Closed when the computer sleeps, the window hides, one computer is picked in the filter, or it comes on screen
 *   (or still has its own connection open: cloudClient `heldComputer`, whose events the list follows already).
 */
import { PRESENCE_EVERY_MS, WATCH_CALLS_FEATURE, WATCH_FEATURE, type CloudAccountView, type MethodName } from '@appubot/protocol';
import { onBrain, viewOfSlot } from '@appubot/chat-core';
import type { GatewayLike } from '../../lib/gateway';
import { isSideView } from '../../lib/store';
import { cloudConnection, loadCloud, useCloud } from './cloudAccount';
import { atThisMac, heldComputer, useCloudLink, watchBrainClient, watchClient, type ClientInfo } from './cloudClient';
import type { ComputerEntry } from './computers';
import { followRoster, stopFollowing } from './rosters';

/** the most computers followed at once */
export const WATCH_MAX = 4;
/** cloud images up to this revision have no watch connection: they are never connected to for the list */
export const WATCHLESS_THROUGH = 30;
/** how old the account read that lets a cloud computer be connected to may be */
export const FRESH_READ_MS = 10_000;
/** a computer that couldn't be followed is tried again after this long at the soonest */
export const RETRY_MS = 60_000;
/** after a drop, a read must be this much newer to count: one from just after may not know the computer went to sleep */
export const SETTLE_MS = 15_000;
/** after the first, second, … drop in a row, the next try waits this long (the last one from then on) */
export const REOPEN_MS: readonly number[] = [15_000, 30_000, 60_000, 120_000, 300_000];
/** a watch connected this long counts as steady: its next drop is a first one again */
export const STEADY_MS = 120_000;
export const reopenAfter = (drops: number): number => REOPEN_MS[Math.min(Math.max(drops, 1), REOPEN_MS.length) - 1]!;

export type WatchCandidate = Pick<ComputerEntry, 'key' | 'kind' | 'team' | 'current' | 'pending' | 'server'>;
export interface WatchTarget { key: string; team?: string; server: boolean; revision?: number; /** its bots run in the cloud itself */ brain?: true }

/** What the rules remember of each computer: the image it was found unable to watch on, when its watch dropped (and how many times in a row), when it was last tried. */
export interface WatchMemory {
  lacking: ReadonlyMap<string, number | null>;
  droppedAt: ReadonlyMap<string, number>;
  drops?: ReadonlyMap<string, number>;
  triedAt: ReadonlyMap<string, number>;
}

/** A cloud computer's state and image revision as the account read says (null: the account doesn't list it). */
function cloudOf(view: CloudAccountView | null, team?: string): { state?: string; revision?: number } | null {
  if (!view) return null;
  const v = team ? viewOfSlot(view, team) : view;
  // a slot the account doesn't list reads as the account itself: not that computer
  if (team && v === view) return null;
  return { state: v?.computer?.state, revision: v?.computer?.computer?.version };
}

/** The computers to follow now, in the list's order, WATCH_MAX at most (`open`: those followed or being opened already). */
export function watchTargets(o: { computers: readonly WatchCandidate[]; view: CloudAccountView | null; visible: boolean; held: string | null; memory: WatchMemory; now: number; open?: ReadonlySet<string> }): WatchTarget[] {
  if (!o.visible) return [];
  const out: WatchTarget[] = [];
  for (const c of o.computers) {
    if (out.length >= WATCH_MAX) break;
    if (c.kind !== 'cloud' || c.current || c.pending || c.key === o.held) continue;
    const tried = o.memory.triedAt.get(c.key);
    if (tried !== undefined && o.now - tried < RETRY_MS && !o.open?.has(c.key)) continue;
    if (c.server) {
      if (c.server !== 'online' || o.memory.lacking.has(c.key)) continue;
      out.push({ key: c.key, ...(c.team ? { team: c.team } : {}), server: true });
      continue;
    }
    if (onBrain(o.view, c.team)) {
      const dropped = o.memory.droppedAt.get(c.key);
      if (dropped !== undefined && o.now - dropped < reopenAfter(o.memory.drops?.get(c.key) ?? 1)) continue;
      out.push({ key: c.key, ...(c.team ? { team: c.team } : {}), server: false, brain: true });
      continue;
    }
    const cloud = cloudOf(o.view, c.team);
    if (!cloud || cloud.state !== 'running' || cloud.revision === undefined || cloud.revision <= WATCHLESS_THROUGH) continue;
    if (o.memory.lacking.has(c.key) && o.memory.lacking.get(c.key) === cloud.revision) continue;
    const dropped = o.memory.droppedAt.get(c.key);
    if (dropped !== undefined) {
      if (o.now - dropped < reopenAfter(o.memory.drops?.get(c.key) ?? 1)) continue;
      // a read from just after the drop doesn't count (one from before it makes the try read afresh)
      const readAt = o.view?.readAt ?? 0;
      if (readAt > dropped && readAt < dropped + SETTLE_MS) continue;
    }
    out.push({ key: c.key, ...(c.team ? { team: c.team } : {}), server: false, revision: cloud.revision });
  }
  return out;
}

/* ---------- the connections ---------- */

interface Watch { target: WatchTarget; client: GatewayLike; offs: (() => void)[]; following: boolean; connectedAt?: number }

/** what the connections are made with (the tests' stand-ins) */
export interface WatchDeps {
  connection(team?: string): Promise<ClientInfo | null>;
  client(info: ClientInfo): GatewayLike;
  /** the connection to a cloud whose bots run in the cloud itself */
  brainClient(team?: string): GatewayLike;
  /** the account read again, seconds old at most (never the computer) */
  freshView(): Promise<CloudAccountView | null>;
  held(): string | null;
  now(): number;
  /** whether the person is at this Mac now (cloudClient `atThisMac`) */
  atMac(): Promise<boolean>;
}
const realDeps: WatchDeps = {
  connection: async (team) => { const c = await cloudConnection(team); return c ? { ...c, ...(team ? { team } : {}) } : null; },
  client: watchClient,
  brainClient: watchBrainClient,
  freshView: () => loadCloud(true),
  held: heldComputer,
  now: () => Date.now(),
  atMac: atThisMac,
};
let deps = realDeps;
export function setWatchDeps(d: Partial<WatchDeps> | null): void { deps = d ? { ...realDeps, ...d } : realDeps; }

const watches = new Map<string, Watch>();
const opening = new Set<string>();
const lacking = new Map<string, number | null>();
const droppedAt = new Map<string, number>();
const drops = new Map<string, number>();
const triedAt = new Map<string, number>();
let listed: readonly WatchCandidate[] = [];
let wired = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let syncDue = 0;
let presenceTimer: ReturnType<typeof setInterval> | null = null;

function visible(): boolean { return typeof document === 'undefined' || document.visibilityState !== 'hidden'; }

function wanted(view = useCloud.getState().view): WatchTarget[] {
  return watchTargets({ computers: listed, view, visible: visible(), held: deps.held(), memory: { lacking, droppedAt, drops, triedAt }, now: deps.now(), open: new Set([...watches.keys(), ...opening]) });
}

/** The rules looked at again in `ms` (the soonest of those asked for): a drop's next try. */
function syncIn(ms: number): void {
  const due = deps.now() + ms;
  if (syncTimer && syncDue <= due) return;
  if (syncTimer) clearTimeout(syncTimer);
  syncDue = due;
  syncTimer = setTimeout(() => { syncTimer = null; syncWatches(); }, ms);
}

/** A read saying a computer whose watch dropped isn't running: it went to sleep, so its next wake is followed at once. */
function forgetSlept(view: CloudAccountView | null): void {
  for (const [key, at] of [...droppedAt]) {
    const c = listed.find((x) => x.key === key);
    if (!c || c.server || onBrain(view, c.team) || !view?.readAt || view.readAt <= at) continue;
    const st = cloudOf(view, c.team)?.state;
    if (st && st !== 'running') { droppedAt.delete(key); drops.delete(key); }
  }
}

/** a followed computer that takes calls from a watch (`WATCH_CALLS_FEATURE`) */
function callable(w: Watch | undefined): w is Watch {
  return !!w && w.following && w.client.state === 'connected' && !!w.client.serverFeatures?.includes(WATCH_CALLS_FEATURE);
}

/** Tells each followed computer whether the person is at this Mac, as the one on screen is told (cloudClient `sayPresence`). */
function sayPresence(only?: Watch): void {
  const ws = only ? [only] : [...watches.values()];
  if (!ws.some(callable)) return;
  void deps.atMac().then((at) => {
    for (const w of ws) if (callable(w) && watches.get(w.target.key) === w) w.client.call('devices.presence', { foreground: at, desk: true }).catch(() => undefined);
  });
}

function presenceTimerFits(): void {
  const any = [...watches.values()].some(callable);
  if (any && !presenceTimer) presenceTimer = setInterval(() => sayPresence(), PRESENCE_EVERY_MS);
  else if (!any && presenceTimer) { clearInterval(presenceTimer); presenceTimer = null; }
}

/**
 * Sends one call to the computer `key` through its watch (only `WATCH_METHODS`): null when it isn't followed now, or
 * takes no calls from a watch (an older one); the caller then goes the way it would without.
 */
export function watchCall<M extends MethodName>(key: string, method: M, params: Parameters<GatewayLike['call']>[1]): Promise<unknown> | null {
  const w = watches.get(key);
  return callable(w) ? w.client.call(method, params as never) : null;
}

/** Ends a watch: its list stays as it was last, as a copy. The close waits a microtask, so a retry the client set up as it dropped is cleared too. */
function closeWatch(key: string): void {
  const w = watches.get(key);
  if (!w) return;
  watches.delete(key);
  w.offs.forEach((f) => f());
  queueMicrotask(() => w.client.close());
  stopFollowing(key);
  presenceTimerFits();
}

/** Still a computer to follow whatever its state (listed, off screen, without its own connection, the window showing): a try given up for any of these isn't a failed one. */
function stillListed(key: string): boolean {
  return visible() && deps.held() !== key && listed.some((c) => c.key === key && !c.current && !c.pending);
}

async function openWatch(t: WatchTarget): Promise<void> {
  opening.add(t.key);
  triedAt.set(t.key, deps.now());
  const givenUp = (): boolean => { if (stillListed(t.key)) return false; triedAt.delete(t.key); return true; };
  try {
    // a cloud computer only on a read seconds old that still says it's running: a sleeping one would wake for the connection
    if (!t.server && !t.brain) {
      const view = await deps.freshView();
      if (givenUp() || !view?.readAt || deps.now() - view.readAt > FRESH_READ_MS) return;
      if (!wanted(view).some((x) => x.key === t.key)) return;
    }
    const info = t.brain ? null : await deps.connection(t.team);
    if (givenUp() || (!info && !t.brain) || !wanted().some((x) => x.key === t.key) || watches.has(t.key)) return;
    const client = info ? deps.client(info) : deps.brainClient(t.team);
    const w: Watch = { target: t, client, offs: [], following: false };
    w.offs = [
      client.onState((state) => {
        if (watches.get(t.key) !== w) return;
        if (state === 'connected') {
          // a computer from before watch connections counts this one as someone using it: closed at once
          if (t.brain || client.serverFeatures?.includes(WATCH_FEATURE)) {
            w.following = true;
            w.connectedAt = deps.now();
            triedAt.delete(t.key); droppedAt.delete(t.key);
            sayPresence(w);
            presenceTimerFits();
            return;
          }
          lacking.set(t.key, t.revision ?? null);
          closeWatch(t.key);
          return;
        }
        if (state === 'connecting') return;
        // dropped (it went to sleep, or the network did), timed out or refused: never retried by the client, which
        // would wake it; the rules try again later on a fresh read (a steady connection's drop counts as a first)
        const now = deps.now();
        const n = w.connectedAt !== undefined && now - w.connectedAt >= STEADY_MS ? 1 : (drops.get(t.key) ?? 0) + 1;
        drops.set(t.key, n);
        droppedAt.set(t.key, now);
        triedAt.delete(t.key);
        closeWatch(t.key);
        syncIn(reopenAfter(n));
      }),
      client.onAny((event, payload) => { if (w.following && watches.get(t.key) === w) followRoster(t.key, event, payload); }),
    ];
    watches.set(t.key, w);
    client.connect();
  } catch (e) {
    console.warn('[cloud] following a computer’s list failed', e instanceof Error ? e.message : String(e));
  } finally {
    opening.delete(t.key);
  }
}

/** Brings the connections in line with the rules as things stand now. */
export function syncWatches(): void {
  const want = wanted();
  const keys = new Set(want.map((t) => t.key));
  for (const key of [...watches.keys()]) if (!keys.has(key)) closeWatch(key);
  for (const t of want) if (!watches.has(t.key) && !opening.has(t.key)) void openWatch(t);
}

function wire(): void {
  if (wired) return;
  wired = true;
  document.addEventListener('visibilitychange', syncWatches);
  if (typeof window !== 'undefined') { window.addEventListener('focus', () => sayPresence()); window.addEventListener('blur', () => sayPresence()); }
  useCloud.subscribe((st, before) => { if (st.view !== before.view) { forgetSlept(st.view); syncWatches(); } });
  useCloudLink.subscribe((st, before) => { if (st.conn !== before.conn || st.computer !== before.computer || st.team !== before.team) syncWatches(); });
}

/**
 * The computers the sidebar lists while it lists every one (none while one is picked, or there is only one): the awake
 * ones not on screen are followed live. The sidebar calls it as its list changes.
 */
export function watchAll(computers: readonly WatchCandidate[]): void {
  if (isSideView()) return;
  listed = computers;
  if (computers.length) wire();
  syncWatches();
}

/** The computers followed now (tests). */
export function watchedKeys(): string[] { return [...watches.keys()]; }

/** Everything forgotten and closed (tests). */
export function resetWatches(): void {
  listed = [];
  for (const key of [...watches.keys()]) closeWatch(key);
  lacking.clear(); droppedAt.clear(); drops.clear(); triedAt.clear(); opening.clear();
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = null;
  presenceTimerFits();
}
