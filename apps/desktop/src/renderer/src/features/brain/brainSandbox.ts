/**
 * The computer on demand of an account whose cloud is its brain (protocol `sandbox.ts`), as the computer entry shows
 * it: where it is (read once the brain's gateway answers, then kept by its `sandbox.status` events), a start, and what
 * the screen's card reads of it. Its screen opens as a computer's does (`cloudAccount.desktopLink` answers its VNC
 * link), so the Computer tab and Open desktop are the computer's own. Only where the account has no computer of its
 * own and the brain answers as a gateway, or on a shared plan's or team's brain while that is the cloud connected (`team`).
 *
 * Where the backend keeps several (`computers`, null while it keeps only the one), each bot has its own, and they are
 * listed on the Usage page and beside a group's room (SandboxList.tsx).
 */
import { create } from 'zustand';
import { computerLimitLine, computerStep, onBrain, type LimitLine } from '@appubot/chat-core';
import type { CloudAccountView, SandboxComputer, SandboxComputers, SandboxStart, SandboxStatus } from '@appubot/protocol';
import { sandboxDesktopLink } from '@appubot/client';
import { GatewayError, type GatewayLike } from '../../lib/gateway';
import { brainOwnView, type CloudPhase } from '../cloud/cloudView';
import type { LinkConn } from '../cloud/screenView';
import { cloudCall, useCloud } from '../cloud/cloudAccount';
import { useOwnStatus } from './webBrainStatus';
import { deviceStatus, loadWorkDevices, wakeDevice } from '../devices/deviceStore';

/** how long `teach.start` may take where a computer on demand has to be made for it (the brain gives it as long) */
export const SANDBOX_TEACH_WAIT_MS = 10 * 60_000;

export const useSandbox = create<{ status: SandboxStatus | null; computers: SandboxComputers | null; team?: string }>()(() => ({ status: null, computers: null }));

export { brainOwnView };
/** A cloud's computer is the one on demand: the person's own (no `team`), or a shared plan's or team's. */
export const brainComputerView = (v: CloudAccountView | null | undefined, team?: string): boolean => (team ? onBrain(v, team) : brainOwnView(v));
export function useBrainComputer(team?: string): boolean { return useCloud((s) => brainComputerView(s.view, team)); }
/** the same of the cloud followed now */
const followed = (): boolean => brainComputerView(useCloud.getState().view, useSandbox.getState().team);
const ofTeam = (team: string | undefined): { team?: string } => (team ? { team } : {});

/**
 * What the screen's card and its preview read of the computer on demand, in a computer's words: none (or being
 * saved) sleeps, being made wakes, ready runs. The brain's own connection is always up, so it stands
 * for the screen's only while that is ready; the brain unreachable is still said as it is.
 */
export function sandboxScreenState(s: SandboxStatus | null, conn: LinkConn, linkError?: string): { cloud: CloudPhase; conn: LinkConn; linkError?: string; stopped?: string; step?: string } {
  const failed = conn === 'closed' || conn === 'unauthorized' || conn === 'incompatible' || !!linkError;
  const cloud: CloudPhase = !s ? 'unknown' : s.phase === 'ready' ? 'running' : s.phase === 'starting' || s.phase === 'restoring' ? 'waking' : 'asleep';
  const step = computerStep(s?.phase);
  return { cloud, conn: failed ? conn : s?.phase === 'ready' ? conn : 'idle', ...(linkError ? { linkError } : {}), ...(s?.phase === 'none' && s.error ? { stopped: s.error.message } : {}), ...(step ? { step } : {}) };
}

/**
 * The computer a bot works on (its first, listed before its others); `null` (no bot on screen): the one the person
 * opened. `number`: that one of the bot's and no other.
 */
export const computerOfBot = (list: SandboxComputers, botId: string | null | undefined, number?: number): SandboxComputer | undefined =>
  list.computers.find((c) => (c.botId ?? null) === (botId ?? null) && (number === undefined || (c.number ?? 1) === number));

/** whose each computer listed so far is, and which of theirs, so a screen opened on one goes on to the next in its place */
const placeOf = new Map<string, { botId?: string; number: number }>();
const setAll = (computers: SandboxComputers | null): void => {
  for (const c of computers?.computers ?? []) placeOf.set(c.id, { ...(c.botId ? { botId: c.botId } : {}), number: c.number ?? 1 });
  useSandbox.setState({ computers });
};
/** One of several by its id, or once that one is gone, the one in its place now. */
function computerIn(list: SandboxComputers | null, id: string): SandboxComputer | undefined {
  const place = placeOf.get(id);
  return list?.computers.find((c) => c.id === id) ?? (list && place ? computerOfBot(list, place.botId, place.number) : undefined);
}

/** Where a computer is now: one of several by its id (gone from the list: `none`), else the account's one. */
const statusOf = (id?: string): SandboxStatus | null => statusIn(useSandbox.getState(), id);
function statusIn({ status, computers }: { status: SandboxStatus | null; computers: SandboxComputers | null }, id?: string): SandboxStatus | null {
  return id !== undefined ? computerIn(computers, id) ?? deviceStatus(id) ?? { phase: 'none' } : status;
}

/** What it is doing while it is on its way, for its screen ("Starting"); undefined once it is ready, or for another computer. */
export function useSandboxStep(id?: string): string | undefined {
  const own = useBrainComputer(useSandbox((s) => s.team));
  const phase = useSandbox((s) => statusIn(s, id)?.phase);
  return own ? computerStep(phase) : undefined;
}

/** The account's computer is the one on demand, and it is ready. */
export const sandboxReady = (id?: string): boolean => followed() && statusOf(id)?.phase === 'ready';
/** It is the one on demand and it went (saved and deleted, or its time used up): a dropped screen doesn't bring it back by itself. */
export function sandboxGone(id?: string): boolean {
  const phase = statusOf(id)?.phase;
  return followed() && (phase === 'none' || phase === 'saving');
}

/** Why it isn't there, in the cloud's own words (it didn't start, its files didn't load, its time is used up). */
export function sandboxStopped(id?: string): string | undefined {
  const s = statusOf(id);
  return followed() && s?.phase === 'none' ? s.error?.message : undefined;
}

/** What kept it from starting, or stopped it, when that is a limit of the person's own plan. */
export function useSandboxLimit(id?: string): LimitLine | null {
  const team = useSandbox((s) => s.team);
  const own = useBrainComputer(team);
  const error = useSandbox((s) => { const st = statusIn(s, id); return st?.phase === 'none' ? st.error : undefined; });
  const status = useOwnStatus();
  return own && !team ? computerLimitLine(error, status) : null;
}

const set = (status: SandboxStatus | null): void => { if (status) useSandbox.setState({ status }); };

/** Reads where it is now. */
export async function loadSandbox(): Promise<void> {
  if (!followed()) return;
  const { team } = useSandbox.getState();
  // another cloud on screen by the time it answers: not that one's
  const here = <T>(fn: (v: T) => void) => (v: T): void => { if (useSandbox.getState().team === team) fn(v); };
  await Promise.all([
    cloudCall('cloudAccount.sandbox', ofTeam(team)).then(here(set), () => undefined),
    cloudCall('cloudAccount.sandboxComputers', ofTeam(team)).then(here(setAll), () => undefined),
  ]);
}

/** Starts it (one made unless one is there or on its way); why it can't be is in its status (`sandboxStopped`). */
export async function startSandbox(o: SandboxStart = {}, { team }: { team?: string } = useSandbox.getState()): Promise<SandboxStatus> {
  const s = await cloudCall('cloudAccount.sandboxStart', { ...o, ...ofTeam(team) });
  if (useSandbox.getState().team !== team) return s;
  if (useSandbox.getState().computers) await loadSandbox(); else set(s);
  return s;
}

/**
 * A signed link to the screen of one of several (client `sandboxDesktop.ts`): waited for while it is on its way, its bot's
 * next one started once it is gone (a bot's second and on only the bot starts). Undefined: there is none, and its status says why.
 */
export async function sandboxLink(id: string): Promise<{ websocketUrl: string; expiresAt: number } | undefined> {
  const status = async (): Promise<SandboxStatus> => { await (deviceStatus(id) ? loadWorkDevices() : loadSandbox()); return statusOf(id)!; };
  const { team } = useSandbox.getState();
  let failed = false;
  try {
    return await sandboxDesktopLink({
      screen: () => cloudCall('cloudAccount.sandboxScreen', { id: computerIn(useSandbox.getState().computers, id)?.id ?? id, ...ofTeam(team) }),
      start: async () => {
        const s = await status();
        if (s.phase !== 'none' && s.phase !== 'saving') return s;
        if (deviceStatus(id)) { await wakeDevice(id); return statusOf(id)!; }
        const { botId, number = 1 } = placeOf.get(id) ?? {};
        // a bot starts its other computers itself: only its first is started for the person
        if (number > 1) { failed = true; throw new GatewayError('gone', s.error?.message ?? ''); }
        await startSandbox(botId ? { botId } : {});
        return statusOf(id)!;
      },
      status,
      notReady: (e) => (e instanceof GatewayError && e.code === 'not_ready') || statusOf(id)?.phase === 'none',
      refused: (code, message) => { failed = true; return new GatewayError(code, message); },
    });
  } catch (e) {
    if (failed) return undefined;
    throw e;
  }
}

/** Saves one of several and stops it (refused while a bot is working on it). */
export async function stopSandbox(id: string): Promise<void> {
  await cloudCall('cloudAccount.sandboxStop', { id, ...ofTeam(useSandbox.getState().team) });
  await loadSandbox();
}

/** Follows it on the brain's connection (`team`: whose, where it isn't the person's own): read on each connect, then its events. */
export function followSandbox(client: Pick<GatewayLike, 'onAny' | 'onState'>, team?: string): () => void {
  useSandbox.setState({ team });
  const offs = [
    client.onAny((event, payload) => {
      if (event === 'sandbox.status') set(payload as SandboxStatus);
      else if (event === 'sandbox.computers') setAll(payload as SandboxComputers);
    }),
    client.onState((s) => { if (s === 'connected') void loadSandbox(); }),
  ];
  return () => { for (const off of offs) off(); placeOf.clear(); useSandbox.setState({ status: null, computers: null, team: undefined }); };
}
