/**
 * Every computer's bots live under All: while the sidebar lists every computer, each cloud computer or server that
 * isn't on screen and is awake gets a watch connection (protocol `WATCH_FEATURE`). It hears the list's events alone
 * and is never counted as someone using the computer, so a cloud computer still sleeps when it's idle; its events keep
 * that computer's list in the sidebar up to date (rosters.ts `followRoster`), as this Mac's own are.
 *
 * - At most WATCH_MAX at once, in the list's order; the rest keep their saved copy.
 * - Nothing is ever woken. A cloud computer is connected to only once an account read seconds old says it is running;
 *   nothing reconnects by itself (a drop, a timeout or a refusal closes the connection), and a computer whose
 *   connection dropped is left alone until a newer read says it is running again. A server never sleeps: the account
 *   saying it's online is enough.
 * - A computer that can't watch keeps its saved copy, so nothing holds it awake: a cloud image up to WATCHLESS_THROUGH
 *   is never connected to, and one whose hello doesn't name `watch` is closed at once and left alone until its image
 *   changes.
 * - Closed when the computer sleeps, the window hides, one computer is picked in the filter, or it comes on screen
 *   (or still has its own connection open: cloudClient `heldComputer`, whose events the list follows already).
 */
import { WATCH_FEATURE, type CloudAccountView } from '@appubot/protocol';
import { viewOfSlot } from '@appubot/chat-core';
import type { GatewayLike } from '../../lib/gateway';
import { isSideView } from '../../lib/store';
import { cloudConnection, loadCloud, useCloud } from './cloudAccount';
import { heldComputer, useCloudLink, watchClient, type ClientInfo } from './cloudClient';
import type { ComputerEntry } from './computers';
import { followRoster, stopFollowing } from './rosters';

/** the most computers followed at once */
export const WATCH_MAX = 4;
/** cloud images up to this revision have no watch connection: they are never connected to for the list */
export const WATCHLESS_THROUGH = 30;
/** how old the account read that lets a cloud computer be connected to may be */
export const FRESH_READ_MS = 10_000;
/** a computer that couldn't be followed (or whose watch dropped) is tried again after this long at the soonest */
export const RETRY_MS = 60_000;

export type WatchCandidate = Pick<ComputerEntry, 'key' | 'kind' | 'team' | 'current' | 'pending' | 'server'>;
export interface WatchTarget { key: string; team?: string; server: boolean; revision?: number }

/** What the rules remember of each computer: the image it was found unable to watch on, when its watch dropped, when it was last tried. */
export interface WatchMemory {
  lacking: ReadonlyMap<string, number | null>;
  droppedAt: ReadonlyMap<string, number>;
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
    const cloud = cloudOf(o.view, c.team);
    if (!cloud || cloud.state !== 'running' || cloud.revision === undefined || cloud.revision <= WATCHLESS_THROUGH) continue;
    if (o.memory.lacking.has(c.key) && o.memory.lacking.get(c.key) === cloud.revision) continue;
    const dropped = o.memory.droppedAt.get(c.key);
    if (dropped !== undefined && !((o.view?.readAt ?? 0) > dropped)) continue;
    out.push({ key: c.key, ...(c.team ? { team: c.team } : {}), server: false, revision: cloud.revision });
  }
  return out;
}

/* ---------- the connections ---------- */

interface Watch { target: WatchTarget; client: GatewayLike; offs: (() => void)[]; following: boolean }

/** what the connections are made with (the tests' stand-ins) */
export interface WatchDeps {
  connection(team?: string): Promise<ClientInfo | null>;
  client(info: ClientInfo): GatewayLike;
  /** the account read again, seconds old at most (never the computer) */
  freshView(): Promise<CloudAccountView | null>;
  held(): string | null;
  now(): number;
}
const realDeps: WatchDeps = {
  connection: async (team) => { const c = await cloudConnection(team); return c ? { ...c, ...(team ? { team } : {}) } : null; },
  client: watchClient,
  freshView: () => loadCloud(true),
  held: heldComputer,
  now: () => Date.now(),
};
let deps = realDeps;
export function setWatchDeps(d: Partial<WatchDeps> | null): void { deps = d ? { ...realDeps, ...d } : realDeps; }

const watches = new Map<string, Watch>();
const opening = new Set<string>();
const lacking = new Map<string, number | null>();
const droppedAt = new Map<string, number>();
const triedAt = new Map<string, number>();
let listed: readonly WatchCandidate[] = [];
let wired = false;

function visible(): boolean { return typeof document === 'undefined' || document.visibilityState !== 'hidden'; }

function wanted(view = useCloud.getState().view): WatchTarget[] {
  return watchTargets({ computers: listed, view, visible: visible(), held: deps.held(), memory: { lacking, droppedAt, triedAt }, now: deps.now(), open: new Set([...watches.keys(), ...opening]) });
}

/** Ends a watch: its list stays as it was last, as a copy. The close waits a microtask, so a retry the client set up as it dropped is cleared too. */
function closeWatch(key: string): void {
  const w = watches.get(key);
  if (!w) return;
  watches.delete(key);
  w.offs.forEach((f) => f());
  queueMicrotask(() => w.client.close());
  stopFollowing(key);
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
    if (!t.server) {
      const view = await deps.freshView();
      if (givenUp() || !view?.readAt || deps.now() - view.readAt > FRESH_READ_MS) return;
      if (!wanted(view).some((x) => x.key === t.key)) return;
    }
    const info = await deps.connection(t.team);
    if (givenUp() || !info || !wanted().some((x) => x.key === t.key) || watches.has(t.key)) return;
    const client = deps.client(info);
    const w: Watch = { target: t, client, offs: [], following: false };
    w.offs = [
      client.onState((state) => {
        if (watches.get(t.key) !== w) return;
        if (state === 'connected') {
          // a computer from before watch connections counts this one as someone using it: closed at once
          if (client.serverFeatures?.includes(WATCH_FEATURE)) { w.following = true; triedAt.delete(t.key); droppedAt.delete(t.key); return; }
          lacking.set(t.key, t.revision ?? null);
          closeWatch(t.key);
          return;
        }
        if (state === 'connecting') return;
        // dropped (it went to sleep), timed out or refused: never retried by the client, which would wake it
        droppedAt.set(t.key, deps.now());
        triedAt.set(t.key, deps.now());
        closeWatch(t.key);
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
  useCloud.subscribe((st, before) => { if (st.view !== before.view) syncWatches(); });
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
  lacking.clear(); droppedAt.clear(); triedAt.clear(); opening.clear();
}
