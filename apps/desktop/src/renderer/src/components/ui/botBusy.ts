/**
 * A working bot's whole body moving in a small place (chat-core BOT_BUSY): one Web Animations loop of `transform` on its
 * .ab-bot-tilt layer, so the compositor runs it. It never jumps: a loop starts, changes to another and ends by easing
 * from where the body is. It holds still while the avatar is off screen (data-seen) or the window away (lib/away.ts).
 */
import { busyAt, busyMs, type BotBusy } from '@appubot/chat-core';

/** easing into a loop, or into the next one; and back to rest, ms */
const INTO = 360;
const BACK = 320;
const STEP = 50;

/** in the web's bot list (data-steady) the body keeps its size: where it would squash it dips, this far for all of its height */
const DIP = 30;

interface Mover { busy: BotBusy; reach: number; steady: boolean; phase: () => number; layer: HTMLElement; runs: Animation[]; held: boolean }
const movers = new Map<HTMLElement, Mover>();
const loops = new Map<string, Keyframe[]>();
let watch: MutationObserver | null = null;

export function pose(b: BotBusy, t: number, reach: number, steady = false): string {
  const p = busyAt(b, t, reach);
  const n = (v: number) => String(+v.toFixed(3));
  if (steady) return `translate(${n(p.x)}px, ${n(p.y + (1 - p.sy) * DIP)}px) rotate(${n(p.turn)}deg)`;
  return `translate(${n(p.x)}px, ${n(p.y)}px) rotate(${n(p.turn)}deg) scale(${n(p.sx)}, ${n(p.sy)})`;
}

function frames(b: BotBusy, reach: number, steady: boolean): Keyframe[] {
  const key = `${b} ${reach} ${steady}`;
  let k = loops.get(key);
  if (!k) {
    const steps = Math.round(busyMs(b) / STEP);
    k = Array.from({ length: steps + 1 }, (_, i) => ({ transform: pose(b, i === steps ? 0 : (i / steps) * busyMs(b), reach, steady) }));
    loops.set(key, k);
  }
  return k;
}

const away = () => document.documentElement.hasAttribute('data-away');

function play(m: Mover): void {
  const from = getComputedStyle(m.layer).transform;
  for (const r of m.runs) r.cancel();
  const ms = busyMs(m.busy);
  const at = m.phase() % ms;
  const loop = m.layer.animate(frames(m.busy, m.reach, m.steady), { duration: ms, iterations: Infinity, delay: -at });
  const into = m.layer.animate([{ transform: from }, { transform: pose(m.busy, at + INTO, m.reach, m.steady) }], { duration: INTO, easing: 'cubic-bezier(.37,0,.63,1)' });
  m.runs = [loop, into];
}

/** On screen with the window in front, it moves; otherwise it stays as it is. */
export function fitBusy(el: HTMLElement): void {
  const m = movers.get(el);
  if (!m) return;
  const held = away() || !el.hasAttribute('data-seen');
  if (held === m.held) return;
  m.held = held;
  if (held) for (const r of m.runs) r.pause();
  else play(m);
}

/** Moves the bot in `el` as `busy` does; `phase` says how far into the loop its face is, ms. */
export function startBusy(el: HTMLElement, busy: BotBusy, reach: number, base: number, phase: () => number): void {
  const layer = el.querySelector<HTMLElement>('.ab-bot-tilt');
  if (!layer?.animate) return;
  layer.style.transformOrigin = `50px ${base}px`;
  const was = movers.get(el);
  const m: Mover = { busy, reach, steady: !!el.closest('[data-steady]'), phase, layer, runs: was?.layer === layer ? was.runs : layer.getAnimations(), held: true };
  movers.set(el, m);
  if (!watch) {
    watch = new MutationObserver(() => { for (const x of movers.keys()) fitBusy(x); });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-away'] });
  }
  fitBusy(el);
}

/** Work is over: the body eases back upright. */
export function stopBusy(el: HTMLElement): void {
  const m = movers.get(el);
  if (!m) return;
  movers.delete(el);
  if (!movers.size) { watch?.disconnect(); watch = null; }
  const from = getComputedStyle(m.layer).transform;
  for (const r of m.runs) r.cancel();
  if (from !== 'none') m.layer.animate([{ transform: from }, { transform: 'none' }], { duration: BACK, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
}
