/**
 * ⌘Q on macOS while a bot is working: the first press doesn't quit. It shows the quit hint over the window, and quitting
 * takes holding ⌘Q for HOLD_MS or pressing it again within AGAIN_MS of letting go. The hint stays while the key is
 * held and goes AGAIN_MS after it is let go. Timers are given, so the steps can be tested.
 */
export const HOLD_MS = 1200;
export const AGAIN_MS = 500;

export interface QuitHoldDeps<T> {
  show(): void;
  hide(): void;
  quit(): void;
  setTimer(fn: () => void, ms: number): T;
  clearTimer(timer: T): void;
}

export type QuitHoldState = 'idle' | 'held' | 'released';

export interface QuitHold {
  /** ⌘Q went down (not a key repeat) */
  press(): void;
  /** Q or ⌘ came up */
  release(): void;
  /** the window lost focus: the hint goes and nothing quits */
  cancel(): void;
  state(): QuitHoldState;
}

export function quitHold<T>(d: QuitHoldDeps<T>): QuitHold {
  let state: QuitHoldState = 'idle';
  let timer: { t: T } | null = null;
  const stop = (): void => { if (timer) d.clearTimer(timer.t); timer = null; };
  const after = (fn: () => void, ms: number): void => { stop(); timer = { t: d.setTimer(fn, ms) }; };
  const cancel = (): void => {
    stop();
    if (state !== 'idle') d.hide();
    state = 'idle';
  };
  const quit = (): void => { cancel(); d.quit(); };
  return {
    press() {
      if (state === 'released') return quit();
      if (state === 'held') return;
      state = 'held';
      d.show();
      after(quit, HOLD_MS);
    },
    release() {
      if (state !== 'held') return;
      state = 'released';
      after(cancel, AGAIN_MS);
    },
    cancel,
    state: () => state,
  };
}
