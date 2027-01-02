/**
 * Sign-in before anything else: while the backend asks for it (the catalog's `requireSignIn`) and
 * nobody is signed in on this computer, the window shows its sign-in screen (SignInGate.tsx) in place of setup or the
 * app. Off (the field absent: the switch off, or a backend from before), nothing changes. Someone signed in never sees
 * it. The last answer is kept, so a launch that can't reach the backend still asks once the switch was seen on.
 *
 * Someone who already uses the app on this computer is never taken from what is on screen: a run of the app that
 * opened stays open until it ends, and the next one asks. Only logging out asks at once. With the backend out of
 * reach there is no signing in, so the screen also lets them on for this run. Someone who picked this computer in the
 * first run (`staysHere`) is never asked: for them signing in is a choice, in Settings and on everything that needs it.
 */
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { CloudAccountView } from '@appubot/protocol';
import { localRun } from '../../lib/gateway';
import { IS_WEB } from '../../lib/platform';
import { useCloud } from './cloudAccount';

/**
 * Builds made from this source outside the release workflow: true lets them be used without signing in while the
 * backend asks for it; false (the default) signs them in like the official app.
 */
export const SELF_BUILDS_SKIP_SIGN_IN = false;
/** the release workflow's builds (`VITE_APPUBOT_OFFICIAL=1`, release.yml) */
const OFFICIAL_BUILD = import.meta.env.VITE_APPUBOT_OFFICIAL === '1';
/** whether this build has the sign-in screen at all (never the web build, which signs in on its own page) */
export const BUILD_ASKS_SIGN_IN = !IS_WEB && (OFFICIAL_BUILD || !SELF_BUILDS_SKIP_SIGN_IN);

/** what the window shows: the sign-in screen, the splash while it can't tell yet, or what it showed before */
export type GateState = 'sign-in' | 'wait' | 'open';

/** how long a launch waits for the first account read before showing what it would without the gate */
export const GATE_WAIT_MS = 4000;
const KEY = 'appubot:signInRequired';

/**
 * The gate, pure. `view`: the Mac's account view (null until its first answer, which for someone signed out comes with
 * the catalog). `remembered`: the last catalog's word. While the first answer is out, a setup not done yet (a new
 * install) or a remembered "required" waits on the splash rather than showing setup and pulling it away.
 */
export function gateState(o: { asks: boolean; supported: boolean | null; view: CloudAccountView | null; remembered: boolean; onboarded: boolean; waited: boolean; here?: boolean }): GateState {
  if (!o.asks || o.supported === false || o.here) return 'open';
  if (o.view) {
    if (o.view.signedIn) return 'open';
    return (o.view.catalog ? o.view.catalog.requireSignIn === true : o.remembered) ? 'sign-in' : 'open';
  }
  return !o.waited && (o.remembered || !o.onboarded) ? 'wait' : 'open';
}

function readRemembered(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

const HERE_KEY = 'appubot:staysHere';
/** they picked this computer in the first run: the app works here without an account */
export const useStaysHere = create<{ on: boolean }>()(() => ({ on: (() => { try { return localStorage.getItem(HERE_KEY) === '1'; } catch { return false; } })() }));
export function staysHere(on: boolean): void {
  useStaysHere.setState({ on });
  try { if (on) localStorage.setItem(HERE_KEY, '1'); else localStorage.removeItem(HERE_KEY); } catch { /* no storage: for this run */ }
}

const RUN_KEY = 'appubot:openRun';
/** the run of the app that is open to someone signed out (kept: its window may be closed and opened again) */
const useOpenRun = create<{ run: string | null }>()(() => ({ run: (() => { try { return localStorage.getItem(RUN_KEY); } catch { return null; } })() }));
function openRun(run: string | null): void {
  if (useOpenRun.getState().run === run) return;
  useOpenRun.setState({ run });
  try { if (run) localStorage.setItem(RUN_KEY, run); else localStorage.removeItem(RUN_KEY); } catch { /* no storage: for this window */ }
}
/** Go on without signing in, until the app is started again. */
export const openForNow = (): void => openRun(localRun());

let gated = false;
/** the sign-in screen is up: links and menu items that would open something wait (App.tsx) */
export const signInGated = (): boolean => gated;

/** The gate for the main window (App.tsx), once the window is hydrated. */
export function useSignInGate(hydrated: boolean, onboarded: boolean): GateState {
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  const [remembered, setRemembered] = useState(readRemembered);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!hydrated || !BUILD_ASKS_SIGN_IN) return undefined;
    const timer = setTimeout(() => setWaited(true), GATE_WAIT_MS);
    return () => clearTimeout(timer);
  }, [hydrated]);
  // the catalog's word, kept for the next launch
  const said = view?.catalog ? view.catalog.requireSignIn === true : null;
  useEffect(() => {
    if (said === null) return;
    setRemembered(said);
    try { if (said) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* no storage */ }
  }, [said]);
  const here = useStaysHere((s) => s.on);
  const asked = gateState({ asks: BUILD_ASKS_SIGN_IN, supported, view, remembered, onboarded, waited, here });
  const run = hydrated ? localRun() : null;
  const open = useOpenRun((s) => !!run && s.run === run);
  const was = useRef(false);
  const signedIn = !!view?.signedIn;
  // logged out by the person (a session that ended by itself says why): asked now
  const loggedOut = was.current && !!view && !signedIn && !view.error;
  useEffect(() => {
    was.current = signedIn;
    if (loggedOut) openRun(null);
    else if (onboarded && run && asked === 'open') openRun(run);
  }, [asked, loggedOut, onboarded, run, signedIn]);
  const state = asked === 'sign-in' && open && !loggedOut ? 'open' : asked;
  gated = state !== 'open';
  return state;
}
