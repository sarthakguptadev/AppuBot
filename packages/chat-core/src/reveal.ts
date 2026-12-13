/**
 * Streaming text, shown at an even pace. Text reaches the app in bursts (the agent writes in spurts and the gateway
 * batches what it sends), so painting each burst as it lands looks jerky. Instead the shown length chases the received
 * length like a critically damped spring: it speeds up smoothly when a burst lands, slows as it closes in and never
 * runs past the end. A floor speed finishes the tail quickly and a ceiling keeps a huge paste from flashing in.
 *
 * Each client calls `advanceReveal` once per animation frame (requestAnimationFrame on the desktop and the phone) and
 * re-renders only when it returns a new length to show, which it does at most every `REVEAL_COMMIT_GAP_MS`.
 */

/** Stiffness of the chase, per second: a burst is mostly shown within about a third of a second. */
const CHASE_RATE = 13;
/** Characters per second the reveal never drops under while behind, so the last few don't crawl. */
const FLOOR_SPEED = 90;
/** Characters per second it never goes over. */
const CEILING_SPEED = 2_000;
/** A frame after a long pause (a hidden window stops animation frames) counts as at most this long. */
const LONGEST_FRAME_MS = 50;
/** Shortest wait between two re-renders while catching up; the one that reaches the end never waits. */
export const REVEAL_COMMIT_GAP_MS = 40;

export interface Reveal {
  /** how much is shown, in characters (fractional between frames) */
  at: number;
  /** how fast it is moving, in characters per second */
  speed: number;
  /** the previous frame's time, or null when the reveal is at rest */
  frameAt: number | null;
  /** when it last asked for a re-render, or null before the first */
  committedAt: number | null;
}

/** A reveal at rest with `shown` characters showing. */
export function startReveal(shown: number): Reveal {
  return { at: shown, speed: 0, frameAt: null, committedAt: null };
}

/**
 * One animation frame: moves the reveal toward `length` (all the text received so far). `show` is the whole number
 * of characters to render now, or null when the client should keep what it shows (`showing`); `resting` means it has
 * caught up and needs no more frames until more text arrives.
 */
export function advanceReveal(r: Reveal, now: number, length: number, showing: number): { show: number | null; resting: boolean } {
  const seconds = r.frameAt === null ? 0 : Math.min(now - r.frameAt, LONGEST_FRAME_MS) / 1000;
  r.at = Math.min(r.at, length);
  if (r.at >= length) {
    r.speed = 0;
    r.frameAt = null;
    return { show: null, resting: true };
  }
  r.frameAt = now;

  const gap = length - r.at;
  const decay = Math.exp(-CHASE_RATE * seconds);
  const lag = r.speed - CHASE_RATE * gap;
  let nextGap = (gap - lag * seconds) * decay;
  r.speed = Math.min(CEILING_SPEED, Math.max(0, (r.speed - CHASE_RATE * lag * seconds) * decay));
  nextGap = Math.min(nextGap, gap - FLOOR_SPEED * seconds);
  nextGap = Math.max(nextGap, gap - CEILING_SPEED * seconds);
  r.at = nextGap < 0.01 ? length : length - nextGap;

  const whole = Math.floor(r.at);
  const finished = r.at >= length;
  const due = r.committedAt === null || now - r.committedAt >= REVEAL_COMMIT_GAP_MS;
  const show = whole !== showing && (finished || due) ? whole : null;
  if (show !== null) r.committedAt = now;
  if (finished) {
    r.speed = 0;
    r.frameAt = null;
  }
  return { show, resting: finished };
}

/** Whether `next` only adds to the end of `prev`, so a reveal can carry on; any other change shows at once. */
export function extendsText(prev: string, next: string): boolean {
  return next.length >= prev.length && next.startsWith(prev);
}

/**
 * How often a code block that is still streaming is highlighted again, in ms: about every 160ms for a short block, then
 * growing with its length (highlighting costs about as much as the block is long) up to once a second.
 */
export function highlightCadenceMs(codeLength: number): number {
  return Math.min(1_000, Math.max(160, Math.round(codeLength / 80)));
}
