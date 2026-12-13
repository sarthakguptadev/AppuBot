// Keeping the chat at its newest message. The view sticks to the end while the conversation grows; only the
// reader's own wheel, touch, drag or scroll keys take it away, and coming back to the end (or the arrow) hands it back.
// The decisions are plain functions over the scroller's numbers; `EndFollower` runs them against the element.
import { useEffect, useState, type RefObject } from 'react';

/** The scroller's numbers: how far down it is, how tall its content is, how tall the view is. */
export interface ScrollBox { top: number; height: number; view: number }

/** Within this many pixels of the bottom counts as at the end. */
export const END_SLACK_PX = 1;
/** Leaving the end shows the arrow only after this long, so a quick flick doesn't flash it. */
export const ARROW_DELAY_MS = 150;
/** After a scroll key is let go, how long to wait for the view to start moving before judging where it went. */
export const KEY_SETTLE_MS = 150;
/** the glide to a message you just sent; the message itself is there at once */
export const SEND_GLIDE_MS = 160;
/** the glide to a message picked on the scroll rail */
export const RAIL_GLIDE_MS = 320;
/** a message picked on the rail lands this far under the view's top */
export const RAIL_LANDING_PX = 16;

export const measure = (el: HTMLElement): ScrollBox => ({ top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight });
export const spaceBelow = (b: ScrollBox): number => b.height - b.top - b.view;
export const atEnd = (b: ScrollBox, slack = END_SLACK_PX): boolean => spaceBelow(b) <= slack;
export const overflows = (b: ScrollBox): boolean => b.height > b.view + END_SLACK_PX;
/** fast at first, settling softly */
export const easeOut = (p: number): number => 1 - (1 - p) ** 3;

/** Where a glide is `elapsed` ms into `duration`, and whether it has arrived. */
export function glidePoint(from: number, to: number, elapsed: number, duration: number): { top: number; done: boolean } {
  const p = Math.min(1, Math.max(0, elapsed / duration));
  return { top: from + (to - from) * easeOut(p), done: p >= 1 };
}

/** Where the view settles to show a row `rowOffset` px below the view's top: just under the top, inside the range. */
export const rowLanding = (b: ScrollBox, rowOffset: number): number => Math.min(b.height - b.view, Math.max(0, b.top + rowOffset - RAIL_LANDING_PX));

/**
 * A gesture in hand: the scroll position it began at, whether it may hand the end back (it began while following,
 * close to the end), and whether it is the keyboard's.
 */
export interface Grip { startTop: number; returns: boolean; keys: boolean }

/** what a finished gesture leads to */
export type Outcome = 'follow' | 'follow-and-stick' | 'away';

/** A gesture let go: at the end the chat follows again, anywhere else the reader stays where they are. */
export const outcomeAt = (b: ScrollBox): Outcome => (atEnd(b) ? 'follow' : 'away');

/** A wheel tick's grip (the first tick's, for the rest of a burst), or null for a tick that changes nothing. */
export function wheelGrip(b: ScrollBox, following: boolean, upward: boolean, held: Grip | null): Grip | null {
  if (!upward && following && atEnd(b)) return null;
  if (held) return held;
  // a gesture that starts more than a view above the end is reading, so it never snaps back
  return { startTop: b.top, returns: following && atEnd(b, b.view) && (!upward || atEnd(b)), keys: false };
}

/** A wheel burst once native scrolling has caught up: one that never went up gives the end back if it may. */
export const wheelOutcome = (g: Grip, b: ScrollBox): Outcome => (g.returns && b.top >= g.startTop ? 'follow-and-stick' : outcomeAt(b));

/** Which way a key scrolls the chat, or null for a key that doesn't. */
export function keyHeading(key: string, shift: boolean): 'up' | 'down' | null {
  switch (key) {
    case 'ArrowUp': case 'PageUp': case 'Home': return 'up';
    case 'ArrowDown': case 'PageDown': case 'End': return 'down';
    case ' ': return shift ? 'up' : 'down';
    default: return null;
  }
}

/** An upward key's grip (kept across repeats), or null at the very top where it has nowhere to go. */
export function keyGrip(b: ScrollBox, following: boolean, held: Grip | null): Grip | null {
  if (b.top <= 0) return null;
  if (held?.keys) return held;
  return { startTop: b.top, returns: following && atEnd(b, b.view), keys: true };
}

/** After a key is let go: 'wait' while the view hasn't moved up and there is time left for it to start. */
export function keyOutcome(g: Grip, b: ScrollBox, timeLeft: boolean): Outcome | 'wait' {
  const rose = b.top < g.startTop - END_SLACK_PX;
  if (!rose && timeLeft) return 'wait';
  return g.returns && !rose ? 'follow-and-stick' : outcomeAt(b);
}

/** Should a key press scroll the chat (focus inside it, not typing, no modifiers, Space not pressing a button)? */
export function scrollsChat(e: KeyboardEvent, scroller: HTMLElement | null): boolean {
  const target = e.target;
  if (!scroller || !(target instanceof Element) || !scroller.contains(target)) return false;
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return false;
  if (target.closest('input, textarea, [contenteditable]')) return false;
  return !(e.key === ' ' && target.closest('button, a, [role="button"]'));
}

/** One pending animation frame at a time. */
class Frame {
  private id: number | null = null;
  get pending(): boolean { return this.id !== null; }
  then(run: (time: number) => void): void {
    this.cancel();
    this.id = requestAnimationFrame((time) => { this.id = null; run(time); });
  }
  cancel(): void {
    if (this.id !== null) cancelAnimationFrame(this.id);
    this.id = null;
  }
}

const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The scroll's owner for one chat. `following`: stick to the end as content grows. A gesture takes it away
 * (`grip` while it is in hand); the arrow is asked for through `onArrow` a moment after the reader settles away.
 */
export class EndFollower {
  following = true;
  grip: Grip | null = null;
  /** the next growth glides to the end instead of jumping (a message you just sent) */
  private glideNext = false;
  private readonly judge = new Frame();
  private readonly toEnd = new Frame();
  private readonly toRow = new Frame();
  private arrowTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly scroller: () => HTMLElement | null, private readonly onArrow: (show: boolean) => void) {}

  /** To the end: at once, or gliding (`smooth`). An instant one while a glide runs leaves the glide to get there. */
  stick(smooth = false): void {
    const el = this.scroller();
    if (!el) return;
    this.toRow.cancel();
    if (this.toEnd.pending && !smooth) return;
    this.toEnd.cancel();
    if (!smooth || reduceMotion() || atEnd(measure(el))) { el.scrollTop = el.scrollHeight; return; }
    // the end is measured again every frame: rows may still be landing under the sent message
    this.glide(this.toEnd, el, SEND_GLIDE_MS, () => el.scrollHeight - el.clientHeight);
  }

  /** Follow the end again (and go there, with `stick`). */
  follow(stick: boolean): void {
    this.following = true;
    this.hideArrow();
    if (stick) this.stick();
  }

  /** A gesture began: the end is no longer followed (when there's anything to scroll at all). */
  letGo(): void {
    this.judge.cancel();
    this.toRow.cancel();
    this.glideNext = false;
    const el = this.scroller();
    if (el && overflows(measure(el))) this.following = false;
  }

  /** A pointer or touch let go. */
  release(): void {
    this.grip = null;
    const el = this.scroller();
    if (el) this.settle(outcomeAt(measure(el)));
  }

  wheel(upward: boolean): void {
    const el = this.scroller();
    if (!el) return;
    const grip = wheelGrip(measure(el), this.following, upward, this.grip);
    if (!grip) return;
    this.letGo();
    this.grip = grip;
    // native scrolling lands a frame or two later: judge the burst by where it got to
    this.judge.then(() => this.judge.then(() => {
      this.grip = null;
      this.settle(wheelOutcome(grip, measure(el)));
    }));
  }

  keyDown(e: KeyboardEvent): void {
    const el = this.scroller();
    if (!el || !scrollsChat(e, el)) return;
    const heading = keyHeading(e.key, e.shiftKey);
    if (heading === 'down') this.wheel(false);
    if (heading !== 'up') return;
    const grip = keyGrip(measure(el), this.following, this.grip);
    if (!grip) return;
    this.letGo();
    this.grip = grip;
    this.showArrowSoon();
  }

  /** A key let go (or the window lost focus): key scrolling may only start now, so give it a moment. */
  keyUp(): void {
    const grip = this.grip;
    if (!grip?.keys) return;
    const until = performance.now() + KEY_SETTLE_MS;
    const check = () => {
      const el = this.scroller();
      if (!el || this.grip !== grip) return;
      const outcome = keyOutcome(grip, measure(el), performance.now() < until);
      if (outcome === 'wait') { this.judge.then(check); return; }
      this.grip = null;
      this.settle(outcome);
    };
    this.judge.then(check);
  }

  /** The view scrolled: a reader who comes back down to the end, not mid-gesture, is followed again. */
  scrolled(): void {
    const el = this.scroller();
    if (el && !this.following && !this.grip && atEnd(measure(el))) this.follow(false);
  }

  /** The content or the view changed size. */
  resized(): void {
    if (!this.following) return;
    const smooth = this.glideNext;
    this.glideNext = false;
    this.stick(smooth);
  }

  /** You sent a message from here: whatever the reader was doing, the end comes back, gliding. */
  sent(): void {
    this.judge.cancel();
    this.grip = null;
    this.glideNext = true;
    this.follow(false);
  }

  /** The arrow: back to the end, gliding. */
  backToEnd(): void {
    this.judge.cancel();
    this.grip = null;
    this.following = true;
    this.hideArrow();
    this.stick(true);
  }

  /** The view was moved to something on purpose (a search result): stay there. */
  stay(): void {
    this.following = false;
  }

  /** Glide a row to just under the view's top (the scroll rail), then settle as a let-go gesture would. */
  glideToRow(row: HTMLElement): void {
    const el = this.scroller();
    if (!el) return;
    this.letGo();
    const to = rowLanding(measure(el), row.getBoundingClientRect().top - el.getBoundingClientRect().top);
    if (reduceMotion() || Math.abs(to - el.scrollTop) <= END_SLACK_PX) {
      el.scrollTop = to;
      this.release();
      return;
    }
    this.glide(this.toRow, el, RAIL_GLIDE_MS, () => to, () => this.release());
  }

  dispose(): void {
    clearTimeout(this.arrowTimer);
    this.judge.cancel();
    this.toEnd.cancel();
    this.toRow.cancel();
  }

  private settle(outcome: Outcome): void {
    if (outcome === 'away') { this.following = false; this.showArrowSoon(); return; }
    this.follow(outcome === 'follow-and-stick');
  }

  private glide(frame: Frame, el: HTMLElement, duration: number, target: () => number, arrived?: () => void): void {
    const from = el.scrollTop;
    const began = performance.now();
    const step = (time: number) => {
      const at = glidePoint(from, target(), time - began, duration);
      el.scrollTop = at.top;
      if (at.done) arrived?.();
      else frame.then(step);
    };
    frame.then(step);
  }

  private hideArrow(): void {
    clearTimeout(this.arrowTimer);
    this.arrowTimer = undefined;
    this.onArrow(false);
  }

  private showArrowSoon(): void {
    clearTimeout(this.arrowTimer);
    this.arrowTimer = setTimeout(() => this.onArrow(true), ARROW_DELAY_MS);
  }
}

/**
 * One chat's `EndFollower`, wired to its scroller: scroll keys anywhere in the window (they only count with focus
 * inside the chat), and size changes of the content and of the view (an approval docking onto the composer shrinks it).
 */
export function useEndFollower(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>): { follower: EndFollower; arrow: boolean } {
  const [arrow, setArrow] = useState(false);
  const [follower] = useState(() => new EndFollower(() => scroller.current, setArrow));
  useEffect(() => {
    const down = (e: KeyboardEvent) => follower.keyDown(e);
    const up = () => follower.keyUp();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', up);
    const sizes = new ResizeObserver(() => follower.resized());
    for (const el of [content.current, scroller.current]) if (el) sizes.observe(el);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', up);
      sizes.disconnect();
      follower.dispose();
    };
  }, [follower, scroller, content]);
  return { follower, arrow };
}
