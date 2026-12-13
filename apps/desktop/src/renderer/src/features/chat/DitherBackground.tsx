// The empty chat's moving dot field (Settings › Appearance › Animated background): soft patches of 1-bit dots in the
// page's own ink drift and change shape under sweeping bands, the field cycling through a few looks, the middle kept
// quiet for the greeting. A click on empty space rings out as a ripple of denser dots in the bot's colour (a random
// member's in a group; the accent elsewhere). The maths is in dotField.ts, the painting in dotFieldCanvas.ts; this
// decides when to paint: a slow timer while it only drifts, animation frames while a ripple lives, nothing while the
// window is hidden or unfocused, and a still field under Reduce motion, where only a click's ripple moves.
import { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import { usePaintedPalette } from '../../lib/appearance';
import { useIsDark } from '../../lib/theme';
import { DotFieldCanvas } from './dotFieldCanvas';

/** frame spacing while the field only drifts, and while a ripple runs */
const DRIFT_FRAME_MS = 1000 / 15;
const RIPPLE_FRAME_MS = 1000 / 40;
/** the dots fill in over this long once the field is first painted */
const FILL_IN_MS = 200;
/** inside an invisible parent the field checks back this often */
const HIDDEN_RECHECK_MS = 1000;
/** a press that travels farther than this is a drag, not a click */
const DRAG_PX = 4;
/** presses on controls, links and text fields never ripple */
const CONTROLS =
  "a,button,input,textarea,select,label,[contenteditable='true'],[role='button'],[role='combobox'],[role='menuitem'],[role='option'],[role='textbox'],[role='dialog'],[role='menu'],[role='listbox']";

function themeInk(): { ink: string; accent: string } {
  const style = getComputedStyle(document.documentElement);
  return {
    ink: style.getPropertyValue('--ab-fg').trim() || '#888888',
    accent: style.getPropertyValue('--ab-accent').trim() || '#f58056',
  };
}

/**
 * `colours`: what a click's ripple is drawn in, one picked at random per click (a chat: its bot's colour; a group: its
 * members'); without them, the theme's accent. The newest ripple's colour colours every ripple still showing.
 */
export function DitherBackground({ colours }: { colours?: readonly string[] } = {}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const coloursRef = useRef(colours);
  coloursRef.current = colours;
  const still = !!useReducedMotion();
  // the colours are read when the field is set up: a scheme or palette change sets it up again
  const dark = useIsDark();
  const painted = usePaintedPalette();

  useEffect(() => {
    const box = boxRef.current;
    const canvas = canvasRef.current;
    if (!box || !canvas) return;
    const field = new DotFieldCanvas(canvas, { ...themeInk(), still });

    let timer = 0;
    let frame = 0;
    let fitFrame = 0;
    let paintedAt = -Infinity;

    const filledIn = (nowMs: number) => field.shownFor(nowMs) >= FILL_IN_MS;
    const away = (nowMs: number) => document.hidden || (!document.hasFocus() && filledIn(nowMs));
    const stopClock = () => {
      if (timer) window.clearTimeout(timer);
      if (frame) cancelAnimationFrame(frame);
      timer = 0;
      frame = 0;
    };
    const after = (ms: number, fn: (nowMs: number) => void) => {
      timer = window.setTimeout(() => { timer = 0; fn(performance.now()); }, ms);
    };

    const step = (nowMs: number) => {
      frame = 0;
      if (!field.ready || away(nowMs)) return;
      if (typeof box.checkVisibility === 'function' && !box.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
        after(HIDDEN_RECHECK_MS, step);
        return;
      }
      const spacing = field.rippling ? RIPPLE_FRAME_MS : DRIFT_FRAME_MS;
      if (nowMs - paintedAt >= spacing - 1) {
        paintedAt = nowMs;
        field.paint(nowMs, FILL_IN_MS);
      }
      const moving = !still || !filledIn(nowMs) || field.rippling;
      if (!moving) return;
      if (field.rippling) frame = requestAnimationFrame(step);
      else after(Math.max(0, paintedAt + DRIFT_FRAME_MS - nowMs), step);
    };

    // paint soon; a ripple swaps a waiting drift timer for animation frames
    const nudge = () => {
      if (frame) return;
      if (timer && !field.rippling) return;
      stopClock();
      frame = requestAnimationFrame(step);
    };

    const fit = () => {
      cancelAnimationFrame(fitFrame);
      fitFrame = requestAnimationFrame(() => {
        fitFrame = 0;
        const { width, height } = box.getBoundingClientRect();
        field.fit(width, height);
        paintedAt = -Infinity;
        stopClock();
        nudge();
      });
    };

    // the empty chat's own surface hears the clicks: its greeting, suggestions and composer sit over the canvas
    const surface = box.parentElement ?? box;
    let pressed: { id: number; x: number; y: number } | null = null;
    const onDown = (e: PointerEvent) => {
      pressed = null;
      if (e.button !== 0 || !e.isPrimary) return;
      if (e.target instanceof Element && e.target.closest(CONTROLS)) return;
      pressed = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const onUp = (e: PointerEvent) => {
      const p = pressed;
      pressed = null;
      if (!p || p.id !== e.pointerId || Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_PX) return;
      if (window.getSelection()?.isCollapsed === false) return;
      const at = box.getBoundingClientRect();
      const choices = coloursRef.current;
      const colour = choices?.length ? choices[Math.floor(Math.random() * choices.length)] : undefined;
      field.ring(e.clientX - at.left, e.clientY - at.top, colour, performance.now());
      nudge();
    };
    surface.addEventListener('pointerdown', onDown, { passive: true });
    surface.addEventListener('pointerup', onUp, { passive: true });

    fit();
    // its first report is the size it already has; later ones are real resizes
    const watcher = new ResizeObserver(fit);
    watcher.observe(box);
    document.addEventListener('visibilitychange', nudge);
    window.addEventListener('focus', nudge);

    return () => {
      surface.removeEventListener('pointerdown', onDown);
      surface.removeEventListener('pointerup', onUp);
      document.removeEventListener('visibilitychange', nudge);
      window.removeEventListener('focus', nudge);
      watcher.disconnect();
      cancelAnimationFrame(fitFrame);
      stopClock();
    };
  }, [still, dark, painted]);

  return (
    <div ref={boxRef} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      <canvas ref={canvasRef} className="block size-full" />
    </div>
  );
}
