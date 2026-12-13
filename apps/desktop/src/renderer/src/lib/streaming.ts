/**
 * Hooks for text that is still streaming in. `useRevealedText` shows a reply at an even pace instead of in the bursts
 * it arrives in (the pacing itself is chat-core's `advanceReveal`, shared with the phone); `useThrottled` holds back a
 * value whose every change is costly (highlighting a growing code block) to one change per interval, always landing
 * on the latest.
 */
import { useEffect, useRef, useState } from 'react';
import { advanceReveal, extendsText, startReveal, type Reveal } from '@appubot/chat-core';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia(REDUCED_MOTION).matches);
  useEffect(() => {
    const query = window.matchMedia(REDUCED_MOTION);
    const sync = () => setReduced(query.matches);
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);
  return reduced;
}

/** What a reveal is working toward and how far its rendering has got, kept across renders. */
interface Pacer {
  text: string;
  reveal: Reveal;
  showing: number;
  frame: number | null;
}

/**
 * `text` as it should show while `streaming`: what was added since the last render comes in at an even pace. Text that
 * was already there shows at once, and so does any change that isn't an addition at the end; once streaming stops,
 * or with Reduce Motion on, the whole text shows.
 */
export function useRevealedText(text: string, streaming: boolean): string {
  const reducedMotion = useReducedMotion();
  const paced = streaming && !reducedMotion && typeof requestAnimationFrame === 'function';
  const [shown, setShown] = useState(text);
  const pacer = useRef<Pacer>({ text, reveal: startReveal(text.length), showing: text.length, frame: null });

  useEffect(() => {
    const p = pacer.current;
    const stop = () => {
      if (p.frame !== null) cancelAnimationFrame(p.frame);
      p.frame = null;
    };
    const onFrame = (now: number) => {
      p.frame = null;
      const { show, resting } = advanceReveal(p.reveal, now, p.text.length, p.showing);
      if (show !== null) {
        p.showing = show;
        setShown(show >= p.text.length ? p.text : p.text.slice(0, show));
      }
      if (!resting) p.frame = requestAnimationFrame(onFrame);
    };

    const grew = extendsText(p.text, text);
    p.text = text;
    if (!paced || !grew) {
      stop();
      p.reveal = startReveal(text.length);
      p.showing = text.length;
      setShown(text);
    } else if (p.frame === null && p.reveal.at < text.length) {
      p.frame = requestAnimationFrame(onFrame);
    }
  }, [paced, text]);

  useEffect(() => () => {
    if (pacer.current.frame !== null) cancelAnimationFrame(pacer.current.frame);
  }, []);

  return paced ? shown : text;
}

/**
 * `value`, changing at most once every `everyMs` while `active`: the first change shows at once, later ones wait for the
 * interval and the latest of them shows then. Inactive, it is `value` itself.
 */
export function useThrottled<T>(value: T, active: boolean, everyMs: number): T {
  const [held, setHeld] = useState(value);
  const gate = useRef<{ latest: T; shownAt: number | null; pending: ReturnType<typeof setTimeout> | null }>({ latest: value, shownAt: null, pending: null });

  useEffect(() => {
    const g = gate.current;
    g.latest = value;
    const cancel = () => {
      if (g.pending !== null) clearTimeout(g.pending);
      g.pending = null;
    };
    const show = () => {
      g.pending = null;
      g.shownAt = performance.now();
      setHeld(g.latest);
    };
    if (!active) {
      cancel();
      g.shownAt = null;
      setHeld(value);
      return;
    }
    const since = g.shownAt === null ? Infinity : performance.now() - g.shownAt;
    if (since >= everyMs) {
      cancel();
      show();
    } else if (g.pending === null) {
      g.pending = setTimeout(show, everyMs - since);
    }
  }, [active, everyMs, value]);

  useEffect(() => () => {
    if (gate.current.pending !== null) clearTimeout(gate.current.pending);
  }, []);

  return active ? held : value;
}
