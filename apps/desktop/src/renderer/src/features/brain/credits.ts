/**
 * The account's Usage Credits in the window (protocol `credits.ts`): read through its cloud account (the Mac's core, or
 * the page's own session on the web), then kept by the cloud's `credits.updated` while it is connected. Only for an
 * account whose cloud brain is on; null where the backend has none to show, and then nothing about them shows.
 *
 * A shared plan's or team's (`team`) are its account's own: asked over that cloud's connection (`credits.get`), as this
 * person, and kept only while it is the cloud connected.
 *
 * In the web app every read is a request to the backend, so one made moments ago stands for a page opening or the
 * first connect (`creditsFresh`), unless a chat went on since: what that used is only told within a minute.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import type { Credits } from '@appubot/protocol';
import type { GatewayLike } from '../../lib/gateway';
import { IS_WEB } from '../../lib/platform';
import { cloudCall, useCloud } from '../cloud/cloudAccount';

/** `account`: whose they are, so another account signed in never sees them; `shared`: the connected shared plan's or team's */
export const useCreditsStore = create<{ account: string | null; credits: Credits | null; shared?: { team: string; credits: Credits | null } }>()(() => ({ account: null, credits: null }));
/** the shared plan's or team's cloud connected now */
let sharedCloud: { team: string; client: Pick<GatewayLike, 'call'> } | null = null;

const accountNow = (): string | null => { const v = useCloud.getState().view; return v?.signedIn && v.brain === true ? (v.account?.id ?? '') : null; };

/** The balance of the account signed in (with `team`, that shared plan's or team's), read the first time it is asked for; null: none to show. */
export function useCredits(team?: string): Credits | null {
  const account = useCloud((s) => (s.view?.signedIn && s.view.brain === true ? (s.view.account?.id ?? '') : null));
  useEffect(() => { if (account !== null && useCreditsStore.getState().account !== account) void loadCredits(); }, [account]);
  return useCreditsStore((s) => (team ? (s.shared?.team === team ? s.shared.credits : null) : account !== null && s.account === account ? s.credits : null));
}

/** the web app: a balance read or told this lately stands */
const FRESH_MS = 30_000;
/** when the balance shown was asked for or told, whose it is, and whether a chat went on since */
let held: { account: string; at: number; used: boolean } | null = null;
const creditsFresh = (): boolean => IS_WEB && !!held && !held.used && held.account === accountNow() && Date.now() - held.at < FRESH_MS;
/** Reads the balance for a page that opens, unless the one here is fresh. */
export function openCredits(team?: string): Promise<void> { return !team && creditsFresh() ? reading?.done ?? Promise.resolve() : loadCredits(team); }

/** Reads the balance (a failed read keeps what was read); one read at a time for an account. */
let reading: { account: string; done: Promise<void> } | null = null;
export function loadCredits(team?: string): Promise<void> {
  if (team) return readShared(team);
  const account = accountNow();
  if (account === null) return Promise.resolve();
  if (reading?.account === account) return reading.done;
  const mine = { account, done: read(account).finally(() => { if (reading === mine) reading = null; }) };
  reading = mine;
  return mine.done;
}

async function read(account: string): Promise<void> {
  const mine = held = { account, at: Date.now(), used: false };
  try {
    const credits = await cloudCall('cloudAccount.credits', {});
    if (accountNow() === account) useCreditsStore.setState({ account, credits });
  } catch { if (held === mine) held = null; }
}

async function readShared(team: string): Promise<void> {
  const from = sharedCloud;
  if (from?.team !== team) return;
  try {
    const credits = await from.client.call('credits.get', {});
    if (sharedCloud === from) useCreditsStore.setState({ shared: { team, credits } });
  } catch { /* kept */ }
}

/**
 * Follows the balance on the cloud's connection (`team`: whose, where it isn't the person's own): read on each connect,
 * then its events. The web app's first connect takes the one the page just read; a later one always reads (what was
 * told meanwhile was missed).
 */
export function followCredits(client: Pick<GatewayLike, 'call' | 'onAny' | 'onState'>, team?: string): () => void {
  if (team) sharedCloud = { team, client };
  let first = true;
  const offs = [
    client.onAny((event, payload) => {
      if (event !== 'credits.updated') { if (!team && held && /^message\./.test(event)) held.used = true; return; }
      const account = accountNow();
      if (!team && account !== null) held = { account, at: Date.now(), used: false };
      useCreditsStore.setState(team ? { shared: { team, credits: payload as Credits } } : { account, credits: payload as Credits });
    }),
    client.onState((s) => { if (s !== 'connected') return; void (first ? openCredits(team) : loadCredits(team)); first = false; }),
  ];
  return () => {
    for (const off of offs) off();
    if (team) { sharedCloud = null; useCreditsStore.setState({ shared: undefined }); }
  };
}
