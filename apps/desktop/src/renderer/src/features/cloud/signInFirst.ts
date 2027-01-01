/**
 * Sign-in before anything else: while the backend asks for it (the catalog's `requireSignIn`) and
 * nobody is signed in on this computer, the window shows its sign-in screen (SignInGate.tsx) in place of setup or the
 * app. Off (the field absent: the switch off, or a backend from before), nothing changes. Someone signed in never sees
 * it. The last answer is kept, so a launch that can't reach the backend still asks once the switch was seen on.
 */
import { useEffect, useState } from 'react';
import type { CloudAccountView } from '@appubot/protocol';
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
export function gateState(o: { asks: boolean; supported: boolean | null; view: CloudAccountView | null; remembered: boolean; onboarded: boolean; waited: boolean }): GateState {
  if (!o.asks || o.supported === false) return 'open';
  if (o.view) {
    if (o.view.signedIn) return 'open';
    return (o.view.catalog ? o.view.catalog.requireSignIn === true : o.remembered) ? 'sign-in' : 'open';
  }
  return !o.waited && (o.remembered || !o.onboarded) ? 'wait' : 'open';
}

function readRemembered(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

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
  const state = gateState({ asks: BUILD_ASKS_SIGN_IN, supported, view, remembered, onboarded, waited });
  gated = state !== 'open';
  return state;
}
