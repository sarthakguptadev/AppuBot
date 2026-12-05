// Home's charts in dots: the shapes (bars, an area, a ring, a heat strip) as how much ink each spot carries, turned into
// 1-bit dots by the app's own 8×8 ordered dither (features/chat/ditherField.ts). DitherCanvas.tsx draws them. The bar's
// look (a solid cap over a body that thins toward the axis, the picked bar filling in denser) follows dithercn's bar
// chart (https://github.com/opencoredev/dithercn, MIT); the code is AppuBot's.
import { ditherOn } from '../chat/ditherField';

/** a dot's side in CSS px before snapping */
export const DOT_PX = 2;
/** the orange every chart draws its own part in */
export const ORANGE = '#FF7A1F';

/**
 * A dot's side in whole device pixels for a device pixel ratio: 2 CSS px at 100%, 3 at 125% and 150%, 4 at 200%. Every
 * dot is the same square on the device's own grid, so nothing is resampled and nothing blurs.
 */
export function dotCell(dpr: number, px = DOT_PX): number {
  return Math.max(1, Math.round(px * (Number.isFinite(dpr) && dpr > 0 ? dpr : 1)));
}

/** How far a box at `at` CSS px sits off the device grid, as the CSS px to move it by to land on it. */
export function snapOffset(at: number, dpr: number): number {
  const d = at * dpr;
  return (Math.round(d) - d) / dpr;
}

/**
 * What a spot holds: nothing, or an ink (an index into the canvas's inks) and a level 0..1 (the share of dots on).
 * Packed in one number to keep the loop free of objects: `ink + level`, the level held under 1.
 */
export type Sample = number;
export const NONE: Sample = -1;
export const ink = (index: number, level: number): Sample => (level <= 0 ? NONE : index + Math.min(level, 0.999));
export const inkOf = (s: Sample): number => Math.floor(s);

/** Whether the dot at (col, row) is on for a sample (a full level lights every dot). */
export function dotOn(s: Sample, col: number, row: number): boolean {
  if (s < 0) return false;
  const level = s - Math.floor(s);
  return level >= 0.999 || ditherOn(level, col, row);
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/* ---------- bars ---------- */

export interface BarsGeom {
  /** the plot, CSS px */
  width: number;
  height: number;
  /** one value per bar */
  values: readonly number[];
  /** the bar drawn denser and in orange (today, or the one under the pointer); -1 for none */
  picked: number;
  /** 0..1 of the draw-in */
  grow: number;
}

/** the gap between bars, CSS px, and the widest a bar gets */
export const BAR_GAP = 4;
export const BAR_MAX = 28;
/** the solid cap on a bar's top, CSS px */
export const BAR_CAP = 2;

/** Each bar's box: left edge, width and height in CSS px (the plot's bottom is the axis). */
export function barBoxes(g: Pick<BarsGeom, 'width' | 'height' | 'values'>): { x: number; w: number; h: number }[] {
  const n = g.values.length;
  if (!n) return [];
  const max = Math.max(0, ...g.values);
  const slot = g.width / n;
  const w = Math.max(2, Math.min(BAR_MAX, slot - BAR_GAP));
  return g.values.map((v, i) => {
    const h = max > 0 && v > 0 ? Math.max(BAR_CAP + 2, (v / max) * g.height) : 0;
    return { x: i * slot + (slot - w) / 2, w, h };
  });
}

/**
 * The bars: each a solid cap over a body densest under it and thinning toward the axis, in the ink (index 1, the
 * page's own) at a quiet level; the picked bar in orange (index 0), filled in denser. The axis gets a faint line.
 */
export function barsSampler(g: BarsGeom): (x: number, y: number) => Sample {
  const boxes = barBoxes(g);
  const n = boxes.length;
  const slot = n ? g.width / n : 1;
  return (x, y) => {
    if (y >= g.height - 1 && y < g.height) return ink(1, 0.28);
    const i = Math.floor(x / slot);
    const b = boxes[i];
    if (!b || x < b.x || x >= b.x + b.w) return NONE;
    const h = b.h * g.grow;
    const top = g.height - h;
    if (h <= 0 || y < top || y >= g.height - 1) return NONE;
    const picked = i === g.picked;
    if (y < top + BAR_CAP) return ink(picked ? 0 : 1, 1);
    // how far down the body, over the plot's height (a short bar starts where a tall one would be at that height)
    const t = clamp01((y - top) / Math.max(1, g.height * 0.7));
    return picked ? ink(0, lerp(1, 0.42, t)) : ink(1, lerp(0.5, 0.08, t));
  };
}

/* ---------- area ---------- */

/** The curve's height (CSS px from the top) at x, through the points spread evenly across the width, eased between. */
export function curveAt(values: readonly number[], max: number, width: number, height: number, x: number): number {
  const n = values.length;
  if (!n || max <= 0) return height;
  if (n === 1) return height - (values[0]! / max) * height;
  const f = clamp01(x / width) * (n - 1);
  const i = Math.min(n - 2, Math.floor(f));
  const t = f - i;
  const e = t * t * (3 - 2 * t);
  const v = lerp(values[i]!, values[i + 1]!, e);
  return height - (v / max) * height;
}

export interface AreaGeom {
  width: number;
  height: number;
  values: readonly number[];
  /** headroom over the highest point, as a share of the height */
  headroom?: number;
  /** a line along the top, CSS px (0: none) */
  line?: number;
  grow: number;
  /** ink index of the shape (0 orange, 1 the page's ink) */
  inkIndex?: number;
  /** the fill's level under the line and at the bottom */
  top?: number;
  bottom?: number;
}

/** An area under a curve: a solid line along its top, the fill under it thinning toward the bottom. Drawn in from the left. */
export function areaSampler(g: AreaGeom): (x: number, y: number) => Sample {
  const max = Math.max(0, ...g.values) * (1 + (g.headroom ?? 0.12));
  const line = g.line ?? 2;
  const k = g.inkIndex ?? 0;
  const hi = g.top ?? 0.36;
  const lo = g.bottom ?? 0.03;
  const cache = new Map<number, number>();
  return (x, y) => {
    if (x > g.width * g.grow) return NONE;
    const key = Math.round(x * 4);
    let c = cache.get(key);
    if (c === undefined) cache.set(key, (c = curveAt(g.values, max, g.width, g.height, x)));
    if (y < c) return NONE;
    if (line && y < c + line) return ink(k, 1);
    const t = clamp01((y - c) / Math.max(1, g.height - c));
    return ink(k, lerp(hi, lo, Math.sqrt(t)));
  };
}

/* ---------- ring ---------- */

export interface RingGeom {
  size: number;
  /** the band's thickness, CSS px */
  band: number;
  /** 0..1 filled, clockwise from the top */
  value: number;
  grow: number;
  /** the ink of the filled part (0 orange; another index for a warning tone) */
  inkIndex?: number;
}

/** A ring: the filled arc dense from its start and solid at its end, the rest of the band a faint track. */
export function ringSampler(g: RingGeom): (x: number, y: number) => Sample {
  const r = g.size / 2;
  const inner = r - g.band;
  const k = g.inkIndex ?? 0;
  const v = clamp01(g.value) * g.grow;
  return (x, y) => {
    const dx = x - r;
    const dy = y - r;
    const d = Math.hypot(dx, dy);
    if (d > r || d < inner) return NONE;
    // 0 at the top, going clockwise
    let a = Math.atan2(dx, -dy) / (2 * Math.PI);
    if (a < 0) a += 1;
    if (a <= v && v > 0) return ink(k, lerp(0.5, 1, clamp01(a / Math.max(v, 1e-6))));
    return ink(1, 0.22);
  };
}

/* ---------- a share bar ---------- */

/** One bar split into parts by share, each part denser than the next, the first in orange; a hairline of space between. */
export function shareSampler(width: number, height: number, shares: readonly number[], grow: number): (x: number, y: number) => Sample {
  const total = shares.reduce((s, n) => s + Math.max(0, n), 0) || 1;
  const edges: number[] = [];
  let at = 0;
  for (const s of shares) { at += (Math.max(0, s) / total) * width; edges.push(at); }
  return (x, y) => {
    if (y < 0 || y >= height || x > width * grow) return NONE;
    const i = edges.findIndex((e) => x < e);
    if (i < 0) return NONE;
    if (i > 0 && x < edges[i - 1]! + 2) return NONE;
    return shareInk(i);
  };
}

/** each part's dots after the first (orange, solid): the page's ink, lighter part by part */
const SHARE_LEVELS = [1, 0.7, 0.45, 0.28, 0.16];
export const shareInk = (i: number): Sample => (i === 0 ? ink(0, 1) : ink(1, SHARE_LEVELS[Math.min(SHARE_LEVELS.length - 1, i)]!));
