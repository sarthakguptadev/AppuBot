import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ARROW_DELAY_MS, EndFollower, RAIL_GLIDE_MS, SEND_GLIDE_MS, atEnd, easeOut, glidePoint, keyGrip, keyHeading, keyOutcome, rowLanding,
  wheelGrip, wheelOutcome, type ScrollBox,
} from './endFollower';

const box = (top: number, height = 2000, view = 500): ScrollBox => ({ top, height, view });

describe('where the end is', () => {
  it('counts the bottom and the pixel above it as the end', () => {
    expect(atEnd(box(1500))).toBe(true);
    expect(atEnd(box(1499))).toBe(true);
    expect(atEnd(box(1498))).toBe(false);
  });

  it('lands a picked row 16px under the view top, inside the scroll range', () => {
    expect(rowLanding(box(400), 300)).toBe(684);
    expect(rowLanding(box(0), 4)).toBe(0);
    expect(rowLanding(box(1400), 900)).toBe(1500);
  });

  it('eases glides out: quick at first, arriving exactly on time', () => {
    expect(easeOut(0)).toBe(0);
    expect(easeOut(0.5)).toBeCloseTo(0.875);
    expect(easeOut(1)).toBe(1);
    expect(glidePoint(100, 200, 80, 160)).toEqual({ top: 187.5, done: false });
    expect(glidePoint(100, 200, 400, 160)).toEqual({ top: 200, done: true });
  });
});

describe('a wheel', () => {
  it('turning down at the end while following changes nothing', () => {
    expect(wheelGrip(box(1500), true, false, null)).toBeNull();
  });

  it('may hand the end back only when it began following, near the end', () => {
    expect(wheelGrip(box(1200), true, false, null)).toEqual({ startTop: 1200, returns: true, keys: false });
    expect(wheelGrip(box(500), true, false, null)?.returns).toBe(false);
    expect(wheelGrip(box(1500), true, true, null)?.returns).toBe(true);
    expect(wheelGrip(box(1400), true, true, null)?.returns).toBe(false);
    expect(wheelGrip(box(1400), false, false, null)?.returns).toBe(false);
  });

  it('keeps the first tick of a burst as its start', () => {
    const first = { startTop: 900, returns: false, keys: false };
    expect(wheelGrip(box(700), false, true, first)).toBe(first);
  });

  it('gives the end back after a burst that never went up, otherwise judges by where it stopped', () => {
    const g = { startTop: 1200, returns: true, keys: false };
    expect(wheelOutcome(g, box(1200))).toBe('follow-and-stick');
    expect(wheelOutcome(g, box(1100))).toBe('away');
    expect(wheelOutcome({ ...g, returns: false }, box(1500))).toBe('follow');
  });
});

describe('scroll keys', () => {
  it('reads arrows, pages, Home, End and Space (Shift+Space up)', () => {
    expect(['ArrowUp', 'PageUp', 'Home'].map((k) => keyHeading(k, false))).toEqual(['up', 'up', 'up']);
    expect(['ArrowDown', 'PageDown', 'End'].map((k) => keyHeading(k, false))).toEqual(['down', 'down', 'down']);
    expect(keyHeading(' ', false)).toBe('down');
    expect(keyHeading(' ', true)).toBe('up');
    expect(keyHeading('a', false)).toBeNull();
  });

  it('does nothing going up at the very top, and keeps the first press across repeats', () => {
    expect(keyGrip(box(0), true, null)).toBeNull();
    const held = { startTop: 1300, returns: true, keys: true };
    expect(keyGrip(box(1200), true, held)).toBe(held);
    expect(keyGrip(box(1200), true, { ...held, keys: false })).toEqual({ startTop: 1200, returns: true, keys: true });
  });

  it('waits for key scrolling to start, then judges it', () => {
    const g = { startTop: 1500, returns: true, keys: true };
    expect(keyOutcome(g, box(1500), true)).toBe('wait');
    expect(keyOutcome(g, box(1500), false)).toBe('follow-and-stick');
    expect(keyOutcome(g, box(1460), true)).toBe('away');
  });
});

/** a scroller that clamps its position to the range, as an element does */
class FakeScroller {
  scrollHeight = 2000;
  clientHeight = 500;
  private top = 0;
  get scrollTop() { return this.top; }
  set scrollTop(v: number) { this.top = Math.max(0, Math.min(v, this.scrollHeight - this.clientHeight)); }
  getBoundingClientRect() { return { top: 0 }; }
}

/** a scroller whose content height can change, and frames and timers run by hand */
function rig({ reduce = false } = {}) {
  let frames = new Map<number, FrameRequestCallback>();
  let next = 1;
  let clock = 0;
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frames.set(next, cb); return next++; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
  vi.stubGlobal('performance', { now: () => clock });
  const el = new FakeScroller();
  const arrow: boolean[] = [];
  const follower = new EndFollower(() => el as unknown as HTMLElement, (on) => arrow.push(on));
  const frame = (ms = 16) => {
    clock += ms;
    const due = frames;
    frames = new Map();
    for (const cb of due.values()) cb(clock);
  };
  return { el, follower, arrow, frame, pending: () => frames.size };
}

describe('following the end', () => {
  beforeEach(() => { vi.useRealTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('sticks to the end as the content grows', () => {
    const { el, follower } = rig();
    follower.resized();
    expect(el.scrollTop).toBe(1500);
    el.scrollHeight = 2600;
    follower.resized();
    expect(el.scrollTop).toBe(2100);
  });

  it('stops following on a wheel up, shows the arrow a moment later, and growth leaves the reader alone', () => {
    const { el, follower, arrow, frame } = rig();
    follower.stick();
    follower.wheel(true);
    el.scrollTop = 1200;
    frame(); frame();
    expect(follower.following).toBe(false);
    vi.advanceTimersByTime(ARROW_DELAY_MS - 1);
    expect(arrow).not.toContain(true);
    vi.advanceTimersByTime(1);
    expect(arrow[arrow.length - 1]).toBe(true);
    el.scrollHeight = 2600;
    follower.resized();
    expect(el.scrollTop).toBe(1200);
  });

  it('follows again when the reader comes back down to the end', () => {
    const { el, follower, arrow, frame } = rig();
    follower.stick();
    follower.wheel(true);
    el.scrollTop = 1000;
    frame(); frame();
    el.scrollTop = 1500;
    follower.scrolled();
    expect(follower.following).toBe(true);
    expect(arrow[arrow.length - 1]).toBe(false);
  });

  it('a wheel that went nowhere (a nested scroll) gives the end straight back', () => {
    const { el, follower, frame } = rig();
    follower.stick();
    el.scrollTop = 1400;
    follower.wheel(false);
    expect(follower.following).toBe(false);
    frame(); frame();
    expect(follower.following).toBe(true);
    expect(el.scrollTop).toBe(1500);
  });

  it('glides to the end over the send glide, eased out, after you send', () => {
    const { el, follower, frame } = rig();
    el.scrollTop = 1000;
    follower.letGo();
    follower.sent();
    expect(follower.following).toBe(true);
    follower.resized();
    frame(0);
    expect(el.scrollTop).toBe(1000);
    frame(SEND_GLIDE_MS / 2);
    expect(el.scrollTop).toBeCloseTo(1000 + 500 * easeOut(0.5));
    frame(SEND_GLIDE_MS / 2);
    expect(el.scrollTop).toBe(1500);
  });

  it('jumps instead of gliding with Reduce motion', () => {
    const { el, follower, pending } = rig({ reduce: true });
    el.scrollTop = 1000;
    follower.sent();
    follower.resized();
    expect(el.scrollTop).toBe(1500);
    expect(pending()).toBe(0);
  });

  it('glides a picked row up over the rail glide and stops when the reader scrolls', () => {
    const { el, follower, frame, pending } = rig();
    el.scrollTop = 1500;
    const row = { getBoundingClientRect: () => ({ top: -916 }) } as unknown as HTMLElement;
    follower.glideToRow(row);
    expect(follower.following).toBe(false);
    frame(0);
    frame(RAIL_GLIDE_MS / 2);
    expect(el.scrollTop).toBeCloseTo(1500 - 932 * easeOut(0.5));
    follower.letGo();
    expect(pending()).toBe(0);
  });

  it('settles a rail glide where it landed: away from the end, the arrow comes', () => {
    const { el, follower, frame, arrow } = rig();
    el.scrollTop = 1500;
    follower.glideToRow({ getBoundingClientRect: () => ({ top: -916 }) } as unknown as HTMLElement);
    frame(0); frame(RAIL_GLIDE_MS);
    expect(el.scrollTop).toBe(568);
    vi.advanceTimersByTime(ARROW_DELAY_MS);
    expect(arrow[arrow.length - 1]).toBe(true);
  });

  it('the arrow brings the end back, gliding', () => {
    const { el, follower, frame, arrow } = rig();
    el.scrollTop = 600;
    follower.letGo();
    follower.backToEnd();
    expect(arrow[arrow.length - 1]).toBe(false);
    frame(0); frame(SEND_GLIDE_MS);
    expect(el.scrollTop).toBe(1500);
    expect(follower.following).toBe(true);
  });
});
