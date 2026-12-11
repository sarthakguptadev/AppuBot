/*
 * The charts' moving parts: a spring that carries a point to where it is told (the tooltip, the crosshair and the
 * hover band slide between points instead of jumping), and a tween that carries a card's numbers to new ones when a bot
 * changes them. Both stand still with reduced motion.
 */
import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';

export interface Spring { stiffness: number; damping: number }
/** quick and settled: the tooltip, the crosshair, the band */
export const GLIDE: Spring = { stiffness: 300, damping: 30 };
/** slower and softer: the lit stretch of a line */
export const SOFT: Spring = { stiffness: 180, damping: 28 };
/** a little bounce: a donut slice lifting out */
export const BOUNCY: Spring = { stiffness: 400, damping: 25 };

const STEP_S = 1 / 240;
const MAX_FRAME_S = 1 / 20;

export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

interface State { pos: number[]; vel: number[]; raf: number; last: number; on: boolean }

/**
 * Values that follow `target` on a spring while `on`; they jump to it when they first show, when `on` turns back on
 * and when motion is reduced.
 */
export function useSpring(target: readonly number[], on = true, spring: Spring = GLIDE): number[] {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const st = useRef<State | null>(null);
  const goal = useRef(target);
  goal.current = target;
  if (!st.current || !on || !st.current.on || st.current.pos.length !== target.length || reducedMotion()) {
    if (st.current?.raf) cancelAnimationFrame(st.current.raf);
    st.current = { pos: [...target], vel: target.map(() => 0), raf: 0, last: 0, on };
  }
  const key = target.join(',');
  useEffect(() => {
    const s = st.current!;
    if (s.raf || s.pos.every((p, i) => p === goal.current[i])) return;
    s.last = performance.now();
    const frame = (now: number) => {
      let left = Math.min((now - s.last) / 1000, MAX_FRAME_S);
      s.last = now;
      const g = goal.current;
      while (left > 0) {
        const h = Math.min(STEP_S, left);
        for (let i = 0; i < s.pos.length; i++) {
          s.vel[i]! += (spring.stiffness * (g[i]! - s.pos[i]!) - spring.damping * s.vel[i]!) * h;
          s.pos[i]! += s.vel[i]! * h;
        }
        left -= h;
      }
      const rest = s.pos.every((p, i) => Math.abs(g[i]! - p) < 0.05 && Math.abs(s.vel[i]!) < 0.5);
      if (rest) { s.pos = [...g]; s.vel = g.map(() => 0); s.raf = 0; } else s.raf = requestAnimationFrame(frame);
      redraw();
    };
    s.raf = requestAnimationFrame(frame);
  }, [key, on, spring]);
  useEffect(() => () => { if (st.current?.raf) cancelAnimationFrame(st.current.raf); }, []);
  return st.current.pos;
}

/** `value` while it is there, then the last one for `ms` more, and whether it is on its way out */
export function useHeld<T>(value: T | null, ms = 140): [T | null, boolean] {
  const last = useRef<T | null>(value);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  if (value !== null) last.current = value;
  const gone = value === null;
  useEffect(() => {
    if (!gone) return;
    const id = setTimeout(() => { last.current = null; redraw(); }, ms);
    return () => clearTimeout(id);
  }, [gone, ms]);
  return [value ?? last.current, gone];
}

const MORPH_MS = 600;
const easeOut = (p: number) => 1 - (1 - p) ** 3;

/**
 * `value` carried from the last one over 600ms (easing out) whenever `shape` stays the same and `value` changes; a
 * new shape, or reduced motion, shows the new value at once.
 */
export function useMorph<T>(value: T, shape: string, mix: (from: T, to: T, p: number) => T): T {
  const was = useRef<{ value: T; shape: string } | null>(null);
  const run = useRef<{ from: T; start: number; raf: number } | null>(null);
  const [now, setNow] = useState(0);
  useLayoutEffect(() => {
    const prev = was.current;
    was.current = { value, shape };
    if (!prev || prev.value === value) return;
    if (run.current?.raf) cancelAnimationFrame(run.current.raf);
    if (prev.shape !== shape || reducedMotion()) { run.current = null; return; }
    const from = run.current ? mix(run.current.from, prev.value, easeOut(Math.min(1, (performance.now() - run.current.start) / MORPH_MS))) : prev.value;
    const r = { from, start: performance.now(), raf: 0 };
    const tick = (t: number) => {
      setNow(t);
      r.raf = t - r.start < MORPH_MS ? requestAnimationFrame(tick) : 0;
      if (!r.raf && run.current === r) run.current = null;
    };
    r.raf = requestAnimationFrame(tick);
    run.current = r;
    setNow(r.start);
  }, [value, shape]);
  useEffect(() => () => { if (run.current?.raf) cancelAnimationFrame(run.current.raf); }, []);
  const r = run.current;
  if (!r) return value;
  const p = Math.max(0, Math.min(1, ((now || performance.now()) - r.start) / MORPH_MS));
  return p >= 1 ? value : mix(r.from, value, easeOut(p));
}
