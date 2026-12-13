// The empty chat's moving dot field, the maths alone (no canvas): gradient noise for the soft blooms, the looks the
// field cycles through, how much ink a spot carries, how ink becomes 1-bit dots through the 8×8 ordered matrix, and
// how a click's ripple rings out. dotFieldCanvas.ts paints it; DitherBackground.tsx runs it.

import { BAYER8, hashCell } from '@appubot/chat-core';

/* ---------- small curves ---------- */

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function mix(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

/** 0 below `lo`, 1 above `hi`, a smooth S between (zero slope and zero curvature at both ends) */
export function ease(lo: number, hi: number, v: number): number {
  const k = clamp01((v - lo) / (hi - lo));
  return k * k * k * (k * (k * 6 - 15) + 10);
}

/* ---------- gradient noise ---------- */

/** the twelve edge midpoints of a cube: the slopes a grid corner may lean along */
const SLOPES = new Int8Array([1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0, 1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1, 0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1]);

function corner(ix: number, iy: number, iz: number, dx: number, dy: number, dz: number): number {
  const s = ((hashCell(ix, iy, iz) * 12) | 0) * 3;
  return SLOPES[s]! * dx + SLOPES[s + 1]! * dy + SLOPES[s + 2]! * dz;
}

/**
 * Smooth 3D gradient noise in [-1, 1]: every integer corner leans along its own slope and the space between blends
 * them, so it is 0 on the grid and rolls into soft hills and hollows in between. z is time.
 */
export function gradientNoise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const dx = x - ix;
  const dy = y - iy;
  const dz = z - iz;
  const u = ease(0, 1, dx);
  const v = ease(0, 1, dy);
  const w = ease(0, 1, dz);
  const near = mix(
    mix(corner(ix, iy, iz, dx, dy, dz), corner(ix + 1, iy, iz, dx - 1, dy, dz), u),
    mix(corner(ix, iy + 1, iz, dx, dy - 1, dz), corner(ix + 1, iy + 1, iz, dx - 1, dy - 1, dz), u),
    v,
  );
  const far = mix(
    mix(corner(ix, iy, iz + 1, dx, dy, dz - 1), corner(ix + 1, iy, iz + 1, dx - 1, dy, dz - 1), u),
    mix(corner(ix, iy + 1, iz + 1, dx, dy - 1, dz - 1), corner(ix + 1, iy + 1, iz + 1, dx - 1, dy - 1, dz - 1), u),
    v,
  );
  const n = mix(near, far, w);
  return n < -1 ? -1 : n > 1 ? 1 : n;
}

/* ---------- looks ---------- */

/** Bands sweeping one way (`angle`, radians, the way they travel) or rings breathing out from the middle. */
export type Swell = { kind: 'line'; angle: number; gap: number; pace: number } | { kind: 'ring'; gap: number; pace: number };

export interface Look {
  /** bloom size in CSS px across and down (unequal stretches blooms into streaks) */
  spanX: number;
  spanY: number;
  /** the way blooms travel, CSS px per second */
  flowX: number;
  flowY: number;
  /** how fast blooms change shape, noise units per second */
  churn: number;
  /** `gap`: CSS px from one crest to the next; `pace`: crests passing a spot per second */
  swell: Swell;
}

export const LOOKS: readonly Look[] = [
  // tide: round blooms drifting up and right, crossed by diagonal swells
  { spanX: 220, spanY: 175, flowX: 15, flowY: -9, churn: 0.11, swell: { kind: 'line', angle: 0.7, gap: 420, pace: 0.2 } },
  // stream: long streaks sliding sideways under bands that roll down the page
  { spanX: 420, spanY: 95, flowX: 46, flowY: 2, churn: 0.15, swell: { kind: 'line', angle: 1.3, gap: 260, pace: 0.27 } },
  // pulse: blooms with rings breathing out from the middle
  { spanX: 170, spanY: 170, flowX: -8, flowY: 11, churn: 0.13, swell: { kind: 'ring', gap: 340, pace: 0.24 } },
  // rise: tall wisps drifting upwards as bands pass sideways
  { spanX: 120, spanY: 330, flowX: 3, flowY: -24, churn: 0.14, swell: { kind: 'line', angle: -0.25, gap: 330, pace: 0.19 } },
];

/** how long the field holds a look, and the closing stretch of it spent blending into the next */
export const LOOK_HOLD_MS = 18_000;
export const LOOK_BLEND_MS = 4_000;

/**
 * Which looks show `elapsedMs` into the field when it began on look `start`: the current one, the next, and how far
 * the blend into the next has gone (0 for most of a look's hold, rising to 1 over its last `LOOK_BLEND_MS`).
 */
export function lookAt(start: number, elapsedMs: number): { now: Look; next: Look; blend: number } {
  const turn = Math.floor(Math.max(0, elapsedMs) / LOOK_HOLD_MS);
  const into = Math.max(0, elapsedMs) - turn * LOOK_HOLD_MS;
  return {
    now: LOOKS[(start + turn) % LOOKS.length]!,
    next: LOOKS[(start + turn + 1) % LOOKS.length]!,
    blend: ease(LOOK_HOLD_MS - LOOK_BLEND_MS, LOOK_HOLD_MS, into),
  };
}

/** how far the bands bend through a bloom, radians at full bloom */
const SWELL_BEND = 4.5;
/** the fine grain over the blooms: its size, its share, how it drifts */
const GRAIN_SPAN_X = 66;
const GRAIN_SPAN_Y = 52;
const GRAIN_SHARE = 0.28;
const GRAIN_FLOW = -6;
/** gradient noise rarely leaves ±0.5; this spreads the blooms over 0..1 */
const BLOOM_GAIN = 1.5;

/**
 * One look at a spot (x, y) of a field centred on (cx, cy), `t` seconds in: writes the bloom (0..1, how much of a
 * patch the spot is in) to `out[0]` and the swell (0..1, how near a band's crest it is) to `out[1]`.
 */
export function readLook(look: Look, x: number, y: number, cx: number, cy: number, t: number, out: Float64Array): void {
  const broad = gradientNoise3((x - look.flowX * t) / look.spanX, (y - look.flowY * t) / look.spanY, t * look.churn);
  const fine = gradientNoise3((x - GRAIN_FLOW * t) / GRAIN_SPAN_X, y / GRAIN_SPAN_Y, t * 0.25 + 31.7);
  const bloom = clamp01(0.5 + 0.5 * BLOOM_GAIN * ((1 - GRAIN_SHARE) * broad + GRAIN_SHARE * fine));
  const s = look.swell;
  const along = s.kind === 'ring' ? Math.hypot(x - cx, y - cy) : x * Math.cos(s.angle) + y * Math.sin(s.angle);
  out[0] = bloom;
  out[1] = 0.5 + 0.5 * Math.cos(2 * Math.PI * (along / s.gap - s.pace * t) + SWELL_BEND * bloom);
}

/* ---------- ink ---------- */

/** a spot is out of every patch below this bloom and fully inside one above the next */
export const COVER_FROM = 0.42;
export const COVER_TO = 0.76;

/** How much of a patch a spot is in, 0..1, from its bloom; a crest passing lifts the edge a little. */
export function coverOf(bloom: number, swell: number): number {
  return ease(COVER_FROM, COVER_TO, bloom + 0.08 * (swell - 0.5));
}

/** the middle keeps this share of the ink, so the greeting over it stays readable */
export const CALM_FLOOR = 0.44;
/** how wide the calm is, as a share of the half-width and half-height */
const CALM_SPREAD = 0.3;

/** The share of ink a spot (x, y) of a `width` × `height` field keeps: `CALM_FLOOR` in the middle, near 1 by the sides. */
export function calmAt(x: number, y: number, width: number, height: number): number {
  const u = (2 * x) / width - 1;
  const v = (2 * y) / height - 1;
  return 1 - (1 - CALM_FLOOR) * Math.exp(-(u * u + v * v) / (2 * CALM_SPREAD * CALM_SPREAD));
}

/** How much ink a spot carries, 0..1: patches only, most where a crest crosses one, times the calm. */
export function inkOf(cover: number, swell: number, calm: number): number {
  return Math.pow(cover, 1.8) * (0.35 + 0.65 * swell) * calm;
}

/* ---------- the dots ---------- */

/** The level a dot at grid cell (col, row) needs to come on, in (0, 1): the 8×8 matrix tiled over the grid. */
export function bayerThreshold(col: number, row: number): number {
  return (BAYER8[((row & 7) << 3) | (col & 7)]! + 0.5) / 64;
}

/** Whether the dot at (col, row) is on at a level 0..1: a level of k/64 lights k of every 64 dots, evenly spread. */
export function ditherOn(level: number, col: number, row: number): boolean {
  return level > bayerThreshold(col, row);
}

/** the most dots a full-ink spot lights: shading, never a solid fill */
export const DOT_PEAK = 0.6;
/** ink below this lights nothing (no lone dots strewn over the empty field) */
export const DOT_FLOOR = 0.06;

/** The share of a spot's dots that are on, 0..DOT_PEAK, for its ink. */
export function dotShare(ink: number): number {
  return DOT_PEAK * clamp01((ink - DOT_FLOOR) / (1 - DOT_FLOOR));
}

/* ---------- ripples ---------- */

/** how long a ripple lives, and how far its crest has gone when it dies (it slows as it spreads, like water) */
export const RIPPLE_LIFE_MS = 2400;
export const RIPPLE_REACH_PX = 1150;
/** the crest's half-width as it starts and as it ends */
const CREST_START_PX = 20;
const CREST_END_PX = 36;
/** a fainter second crest trails the first by this many crest-widths */
const ECHO_LAG = 2.4;
const ECHO_SHARE = 0.45;
/** the crest's edge wanders by about this many px for every √px of radius */
const WANDER_PER_ROOT_PX = 2.2;
/** and bends by up to this many px with the blooms it passes */
export const RIPPLE_BEND_PX = 40;

export interface Ripple {
  x: number;
  y: number;
  bornMs: number;
  /** random turns of its two wobbles, so no two ripples share an outline */
  lean: number;
  curl: number;
}

/** The crest's distance from where it started, `ageMs` in: fast at first, easing out to `RIPPLE_REACH_PX`. */
export function crestRadius(ageMs: number): number {
  const p = clamp01(ageMs / RIPPLE_LIFE_MS);
  return RIPPLE_REACH_PX * (1 - Math.pow(1 - p, 1.8));
}

/**
 * How strongly a ripple shows at (dx, dy) from where it started, 0..1: a crest travelling out with a fainter one
 * behind it, its outline wobbling with the ripple's own turns and `bend` (px, the same for every ripple at a spot),
 * fading as it ages. `t` (seconds) slowly turns the wobble.
 */
export function rippleAt(r: Pick<Ripple, 'lean' | 'curl'>, ageMs: number, dx: number, dy: number, bend: number, t: number): number {
  if (ageMs < 0 || ageMs >= RIPPLE_LIFE_MS) return 0;
  const p = ageMs / RIPPLE_LIFE_MS;
  const radius = crestRadius(ageMs);
  const width = mix(CREST_START_PX, CREST_END_PX, p);
  const distance = Math.hypot(dx, dy);
  const slack = width * (ECHO_LAG + 3) + RIPPLE_BEND_PX + WANDER_PER_ROOT_PX * Math.sqrt(radius);
  if (distance > radius + slack || distance < radius - slack) return 0;
  const angle = Math.atan2(dy, dx);
  const wander = WANDER_PER_ROOT_PX * Math.sqrt(radius) * (0.6 * Math.sin(2 * angle + r.lean + 0.5 * t) + 0.4 * Math.sin(5 * angle + r.curl - 0.8 * t));
  const o = (distance - radius - wander - bend) / width;
  const crest = Math.exp(-1.4 * o * o) + ECHO_SHARE * Math.exp(-1.4 * (o + ECHO_LAG) * (o + ECHO_LAG));
  return clamp01(crest * Math.pow(1 - p, 1.6));
}

/** a spot is the ripple's (drawn in its colour) from this strength up */
export const RING_MIN = 0.1;

/** The share of a spot's dots a ripple lights: the field's own plus a band that is thickest across a patch. */
export function ringShare(ripple: number, ink: number, cover: number): number {
  if (ripple < RING_MIN) return 0;
  return Math.min(1, dotShare(ink) + ripple * (0.35 + 0.6 * cover));
}
