import { appearanceNow } from './appearance';

/*
 * The app's interface sounds, off unless turned on (Settings › Appearance › Sounds): a soft tick when a choice is made
 * (a card's size or a menu item on the Dashboard) and a low two-note fall when something failed (lib/said.ts). Both are made
 * here with Web Audio, quiet and short, with nothing to load.
 */
export type Sound = 'select' | 'error';

let ctx: AudioContext | null = null;
let last: Record<Sound, number> = { select: 0, error: 0 };

function context(): AudioContext | null {
  if (typeof AudioContext === 'undefined') return null;
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/** a tone from `from` to `to` Hz over `ms`, rising to `peak` in 4 ms and dying away, `at` seconds from now */
function tone(c: AudioContext, type: OscillatorType, from: number, to: number, ms: number, peak: number, at = 0): void {
  const start = c.currentTime + at;
  const end = start + ms / 1000;
  const osc = c.createOscillator();
  const gain = c.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, end);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(gain).connect(c.destination);
  osc.start(start);
  osc.stop(end + 0.02);
}

/** Plays `sound` if sounds are on; the same sound again within 60 ms is let go. `force` plays it regardless (the setting's own preview). */
export function playSound(sound: Sound, force = false): void {
  if (!force && !appearanceNow().sounds) return;
  const now = performance.now();
  if (now - last[sound] < 60) return;
  last = { ...last, [sound]: now };
  const c = context();
  if (!c) return;
  if (sound === 'select') {
    tone(c, 'sine', 1320, 990, 45, 0.05);
    tone(c, 'triangle', 2640, 1980, 25, 0.012);
  } else {
    tone(c, 'triangle', 392, 370, 110, 0.07);
    tone(c, 'triangle', 294, 262, 170, 0.07, 0.11);
  }
}
