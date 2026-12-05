/**
 * The computer a checkout from the Add a computer dialog was for. The checkout's return is detected as a first plan's
 * is (the core reads the account again when the browser comes back, and often for a while after), so the new computer
 * arrives in the account view: the rail lists it while it is being set up, and once it can work it is put on screen,
 * unless a dialog is open over the window by then (the rail has it). Kept for this run only, and not for long: a
 * checkout left open in the browser for the night opens nothing by itself the next day.
 */
import type { CloudAccountView } from '@appubot/protocol';
import { computerSlot } from '@appubot/chat-core';
import { getState } from '../../lib/store';
import { useCloud } from './cloudAccount';
import { switchComputer } from './cloudClient';
import { canWork, cloudPhase, computerAsView, extraComputers, hasComputer } from './cloudView';

/** how long a checkout is waited for */
const WAIT_MS = 30 * 60_000;

let waiting: { known: ReadonlySet<string>; until: number } | null = null;

/** A checkout for one more computer is about to open: the computers the account lists now aren't the one it is for. */
export function expectAddedComputer(now = Date.now()): void {
  waiting = { known: new Set(extraComputers(useCloud.getState().view).map((c) => c.id)), until: now + WAIT_MS };
}

/** The checkout never opened: nothing is waited for. */
export function forgetAddedComputer(): void {
  waiting = null;
}

/** The computer the account lists now and didn't before (`known`), and whether it can be worked on yet. */
export function addedComputer(view: CloudAccountView | null | undefined, known: ReadonlySet<string>): { id: string; ready: boolean } | null {
  const fresh = extraComputers(view).find((c) => !known.has(c.id));
  if (!fresh || !view) return null;
  const v = computerAsView(view, fresh);
  return { id: fresh.id, ready: hasComputer(v) && canWork(cloudPhase(v)) };
}

/** Puts the computer a checkout from here was for on screen once it is ready. Mount once. */
export function watchAddedComputer(now: () => number = Date.now): () => void {
  return useCloud.subscribe((s, before) => {
    if (!waiting || s.view === before.view) return;
    if (now() > waiting.until) { waiting = null; return; }
    const added = addedComputer(s.view, waiting.known);
    if (!added?.ready) return;
    waiting = null;
    if (getState().modal) return;
    void switchComputer('cloud', computerSlot(added.id));
  });
}
