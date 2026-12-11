// How the builder's cursor moves from one point to another: along a gentle curve (a wider sweep across a long way), fast
// in the middle and soft at both ends, taking longer the farther it goes (but never long), and the motion it plans
// sampled at any moment. Pure, so it can be tested on its own.

export interface Pt { x: number; y: number }
export interface Move { from: Pt; to: Pt; bend: Pt; ms: number; long: boolean }

/** a move this far is a long one */
export const LONG_MOVE = 900;
/** the builder's cursor moves a little slower than a hand would */
export const PACE = 1.35;

const dist = (a: Pt, b: Pt) => Math.hypot(b.x - a.x, b.y - a.y);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** soft start and end (the fifth-order smooth step) */
const smooth = (k: number) => k * k * k * (k * (k * 6 - 15) + 10);
const inOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

/** A move from `from` to `to`, or null when there's nowhere to go. */
export function planMove(from: Pt, to: Pt): Move | null {
  const d = dist(from, to);
  if (d < 0.5) return null;
  const long = d > LONG_MOVE;
  const ms = (long ? clamp(360 + 0.33 * d, 450, 1100) : clamp(60 + 145 * Math.log2(1 + d / 24), 180, 1300)) * PACE;
  // the curve bows to one side: up when going right, down when going left
  const side = to.x >= from.x ? -1 : 1;
  const nx = -(to.y - from.y) / d;
  const ny = (to.x - from.x) / d;
  const bow = d * (long ? 0.2 : 0.025) * side;
  return { from, to, bend: { x: (from.x + to.x) / 2 + nx * bow, y: (from.y + to.y) / 2 + ny * bow }, ms, long };
}

/** where a move is `elapsed` ms in (its end once done) */
export function pointAt(m: Move, elapsed: number): Pt {
  const k = clamp(elapsed / m.ms, 0, 1);
  const u = m.long ? inOut(k) : smooth(k);
  const v = 1 - u;
  return { x: v * v * m.from.x + 2 * v * u * m.bend.x + u * u * m.to.x, y: v * v * m.from.y + 2 * v * u * m.bend.y + u * u * m.to.y };
}

/**
 * Steps (by id) split into up to `count` lanes by where they sit, left to right, cut at the widest gaps between
 * neighbours; steps not on screen go in the last lane.
 */
export function splitLanes(ids: readonly string[], centre: (id: string) => Pt | undefined, count: number): string[][] {
  const known = ids.flatMap((id) => { const c = centre(id); return c ? [{ id, c }] : []; }).sort((a, b) => a.c.x - b.c.x || a.c.y - b.c.y);
  const unknown = ids.filter((id) => !centre(id));
  const lanes = Math.min(count, Math.max(1, known.length));
  const cuts = known.slice(1).map((e, i) => ({ at: i + 1, gap: dist(known[i]!.c, e.c) })).sort((a, b) => b.gap - a.gap).slice(0, lanes - 1).map((c) => c.at).sort((a, b) => a - b);
  const out: string[][] = [];
  let start = 0;
  for (const cut of [...cuts, known.length]) { out.push(known.slice(start, cut).map((e) => e.id)); start = cut; }
  out[out.length - 1]!.push(...unknown);
  return out.filter((l) => l.length);
}

/** each cursor its nearest lane (the closest pairs first), one lane each */
export function matchLanes(lanes: readonly string[][], centre: (ids: readonly string[]) => Pt | undefined, starts: readonly Pt[]): string[][] {
  const out: string[][] = starts.map(() => []);
  const pairs = starts.flatMap((s, member) => lanes.map((lane, i) => { const c = centre(lane); return { member, i, far: c ? dist(s, c) : Infinity }; })).sort((a, b) => a.far - b.far);
  const taken = { m: new Set<number>(), l: new Set<number>() };
  for (const p of pairs) {
    if (taken.m.has(p.member) || taken.l.has(p.i)) continue;
    taken.m.add(p.member);
    taken.l.add(p.i);
    out[p.member] = [...lanes[p.i]!];
  }
  return out;
}
