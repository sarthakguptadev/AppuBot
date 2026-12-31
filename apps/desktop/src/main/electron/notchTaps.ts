/**
 * A finger tapping a MacBook's camera housing, felt by the Swift helper from the Mac's light, motion and lid sensors
 * (`appubot-helper notch-taps`: one `{"event":"notchTap"}` line a tap). It asks for no permission and sends nothing
 * else. It runs in a process of its own, which ends with AppuBot, and is started again if it stops by itself; on a Mac
 * without those sensors it says so and is left alone until AppuBot starts again. Settings' Calibrate is another run of
 * it (`notch-taps calibrate`), which says each step and the sensitivity it picked.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Settings } from '@appubot/protocol';
import type { NotchCalibration } from '../../preload/api';

export type TapSensitivity = Settings['floating']['glanceTapSensitivity'];

const AGAIN_MS = 5000;
/** a helper that keeps stopping is left alone after this many starts in a row without a tap */
const TRIES = 5;
/** a helper has said that this Mac has no such sensors, or isn't there itself */
let none = false;
/** one helper at a time: each sets the sensors' pace as it starts, and puts it back as it ends */
let running: ChildProcess | null = null;

/** Runs the helper once the one before has ended. `ended`: it stopped by itself. */
function run(helper: string, args: string[], heard: (line: Record<string, unknown>) => void, ended: () => void): () => void {
  let child: ChildProcess | null = null;
  let off = false;
  const start = (): void => {
    if (off) return;
    if (running) { running.once('close', start); return; }
    const p = spawn(helper, ['notch-taps', ...args], { stdio: ['pipe', 'pipe', 'ignore'] });
    running = child = p;
    p.stdin!.on('error', () => undefined);
    createInterface({ input: p.stdout! }).on('line', (text) => {
      let line: Record<string, unknown>;
      try { line = JSON.parse(text) as Record<string, unknown>; } catch { return; }
      if (line.event === 'notchTapsUnavailable') none = true;
      if (!off) heard(line);
    });
    p.on('error', () => { none = true; });
    // `close`, not `exit`: what it printed last has been read by then
    p.on('close', () => {
      if (running === p) running = null;
      if (off) return;
      off = true;
      ended();
    });
  };
  start();
  return () => {
    if (off) return;
    off = true;
    const p = child;
    if (!p) return;
    p.stdin?.end();
    p.kill();
    // one that doesn't end would keep the next from starting
    setTimeout(() => { if (running === p) p.kill('SIGKILL'); }, 2000).unref?.();
  };
}

/** `missing`: this Mac can't feel taps, so none will come. */
export function watchNotchTaps(helper: string, on: { tap: () => void; ready?: () => void; missing?: () => void }, sensitivity: TapSensitivity): () => void {
  let again: NodeJS.Timeout | undefined;
  let tries = 0;
  let end = (): void => undefined;
  const start = (): void => {
    tries++;
    end = run(helper, [sensitivity], (line) => {
      if (line.event === 'notchTapsReady') on.ready?.();
      else if (line.event === 'notchTap') { tries = 0; on.tap(); }
    }, () => {
      if (none) on.missing?.();
      else if (tries < TRIES) again = setTimeout(start, AGAIN_MS);
    });
  };
  if (none) again = setTimeout(() => on.missing?.(), 0); else start();
  return () => { clearTimeout(again); end(); };
}

/** A helper has run and this Mac can't feel taps. */
export const notchTapsMissing = (): boolean => none;

/** Finds the sensitivity to use: tells each step, then `picked` or `failed`, always one of the two unless it is ended. */
export function calibrateNotchTaps(helper: string, tell: (c: NotchCalibration) => void): () => void {
  let over = false;
  return run(helper, ['calibrate'], (line) => {
    if (line.event !== 'notchCalibration') return;
    const { event: _event, ...said } = line;
    over = 'picked' in said || 'failed' in said;
    tell(said as NotchCalibration);
  }, () => { if (!over) tell({ failed: 'sensors' }); });
}
