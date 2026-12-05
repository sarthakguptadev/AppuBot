/**
 * The dots' drawing (protocol dots.ts): each body as an SVG path in a 120-unit box centred on 0,0 (radius ~40), and
 * where its face sits. Bodies are sampled from simple curves (superellipses, rounded polygons, unions of discs,
 * parametric drops and hearts), fitted to the same size and cached.
 */
import type { DotShape } from '@appubot/protocol';

type Pt = readonly [number, number];
const TAU = Math.PI * 2;
/** the body's radius in the box */
export const BODY_R = 40;

const superellipse = (n: number, a: number, b: number, N = 96): Pt[] =>
  Array.from({ length: N }, (_, i) => {
    const t = (TAU * i) / N, c = Math.cos(t), s = Math.sin(t);
    return [a * Math.sign(c) * Math.abs(c) ** (2 / n), b * Math.sign(s) * Math.abs(s) ** (2 / n)] as const;
  });

/** a polygon whose corners are rounded with quadratic curves, `k` of each edge given to each corner */
function roundedPolygon(v: readonly Pt[], k: number, steps = 14): Pt[] {
  const out: Pt[] = [];
  v.forEach((q, i) => {
    const p = v[(i - 1 + v.length) % v.length]!, r = v[(i + 1) % v.length]!;
    const a: Pt = [q[0] + (p[0] - q[0]) * k, q[1] + (p[1] - q[1]) * k];
    const b: Pt = [q[0] + (r[0] - q[0]) * k, q[1] + (r[1] - q[1]) * k];
    for (let j = 0; j <= steps; j++) {
      const u = j / steps, m = 1 - u;
      out.push([m * m * a[0] + 2 * m * u * q[0] + u * u * b[0], m * m * a[1] + 2 * m * u * q[1] + u * u * b[1]]);
    }
  });
  return out;
}

/** the outline of overlapping discs [x, y, r], seen from the middle: for each direction, the farthest edge */
function discUnion(discs: readonly (readonly [number, number, number])[], N = 120): Pt[] {
  return Array.from({ length: N }, (_, i) => {
    const a = (TAU * i) / N, dx = Math.sin(a), dy = -Math.cos(a);
    let far = 0;
    for (const [x, y, r] of discs) {
      const along = dx * x + dy * y;
      const d = along * along - (x * x + y * y) + r * r;
      if (d >= 0) far = Math.max(far, along + Math.sqrt(d));
    }
    return [far * dx, far * dy] as const;
  });
}

const polar = (f: (a: number) => number, N = 120): Pt[] =>
  Array.from({ length: N }, (_, i) => { const a = (TAU * i) / N, r = f(a); return [r * Math.sin(a), -r * Math.cos(a)] as const; });

const bump = (a: number, at: number, w: number) => { const d = Math.atan2(Math.sin(a - at), Math.cos(a - at)); return Math.exp(-((d / w) ** 2)); };

/** the body's outline in units (about -1..1), and its face: how far down its middle sits (`y`) and how big it is (`s`) */
const BODIES: Record<DotShape, { pts: () => Pt[]; face: { y: number; s: number }; handle?: boolean }> = {
  round: { pts: () => superellipse(2, 1, 1), face: { y: 0, s: 1 } },
  pebble: { pts: () => superellipse(2.5, 1, 0.86), face: { y: 0.02, s: 0.98 } },
  capsule: { pts: () => superellipse(3.4, 1, 0.6), face: { y: 0, s: 0.8 } },
  drop: { pts: () => Array.from({ length: 120 }, (_, i) => { const t = (TAU * i) / 120; return [1.05 * Math.sin(t) * Math.sin(t / 2) ** 0.85, -Math.cos(t)] as const; }), face: { y: 0.28, s: 0.82 } },
  flame: { pts: () => polar((a) => 0.74 + 0.5 * bump(a, -0.25, 0.38) + 0.18 * bump(a, 0.55, 0.18)).map(([x, y]) => [x, y > 0 ? y * 0.9 : y] as const), face: { y: 0.22, s: 0.82 } },
  triangle: { pts: () => roundedPolygon([[0, -1], [1, 0.74], [-1, 0.74]], 0.3), face: { y: 0.3, s: 0.72 } },
  square: { pts: () => roundedPolygon([[-0.93, -0.9], [0.95, -0.94], [0.92, 0.92], [-0.95, 0.93]], 0.26), face: { y: 0.02, s: 0.95 } },
  briefcase: { pts: () => roundedPolygon([[-1, -0.52], [1, -0.52], [1, 0.74], [-1, 0.74]], 0.16), face: { y: 0.12, s: 0.9 }, handle: true },
  star: { pts: () => roundedPolygon(Array.from({ length: 10 }, (_, i) => { const a = (i * Math.PI) / 5, r = i % 2 ? 0.52 : 1; return [r * Math.sin(a), -r * Math.cos(a)] as const; }), 0.24), face: { y: 0.1, s: 0.74 } },
  heart: { pts: () => Array.from({ length: 140 }, (_, i) => { const t = (TAU * i) / 140, s = Math.sin(t); return [16 * s ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))] as const; }), face: { y: -0.08, s: 0.86 } },
  cloud: { pts: () => discUnion([[-0.6, 0.1, 0.4], [-0.25, -0.2, 0.46], [0.25, -0.22, 0.44], [0.6, 0.08, 0.4], [0.24, 0.3, 0.4], [-0.24, 0.3, 0.4]]), face: { y: 0.05, s: 0.8 } },
  clover: { pts: () => discUnion([[-0.36, -0.36, 0.46], [0.36, -0.36, 0.46], [-0.36, 0.36, 0.46], [0.36, 0.36, 0.46]]), face: { y: 0.02, s: 0.86 } },
};

export interface DotBody {
  /** the outline, an SVG path in the 120-unit box */
  d: string;
  /** a briefcase's handle (stroked), else '' */
  handle: string;
  /** the face's middle (y) and its scale */
  face: { y: number; s: number };
  /** the body's top, for what floats above it */
  top: number;
}

const cache = new Map<DotShape, DotBody>();

/** A shape's body, fitted into the box (its largest side 2 × BODY_R, centred). */
export function dotBody(shape: DotShape): DotBody {
  const hit = cache.get(shape);
  if (hit) return hit;
  const def = BODIES[shape] ?? BODIES.round;
  const raw = def.pts();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of raw) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const k = (2 * BODY_R) / Math.max(x1 - x0, y1 - y0);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // a briefcase leaves room above for its handle
  const lift = def.handle ? 6 : 0;
  const pts = raw.map(([x, y]) => [(x - cx) * k, (y - cy) * k + lift] as const);
  const d = 'M' + pts.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L') + 'Z';
  const top = Math.min(...pts.map((p) => p[1]));
  const handle = def.handle ? `M-13 ${(top + 2).toFixed(1)}V${(top - 8).toFixed(1)}Q-13 ${(top - 13).toFixed(1)} -8 ${(top - 13).toFixed(1)}H8Q13 ${(top - 13).toFixed(1)} 13 ${(top - 8).toFixed(1)}V${(top + 2).toFixed(1)}` : '';
  const body = { d, handle, face: { y: def.face.y * BODY_R + lift, s: def.face.s }, top: def.handle ? top - 13 : top };
  cache.set(shape, body);
  return body;
}

/** relative luminance of #rrggbb */
export function luminance(hex: string): number {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  if (Number.isNaN(n)) return 0.5;
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}

export const DOT_DARK = '#141416';
export const DOT_LIGHT = '#ffffff';
/** the face's colour on a body of `color` */
export function dotInk(ink: 'auto' | 'dark' | 'light', color: string): string {
  if (ink === 'dark') return DOT_DARK;
  if (ink === 'light') return DOT_LIGHT;
  // the one with more contrast (WCAG), a little in favour of dark eyes
  const l = luminance(color);
  return ((l + 0.05) / 0.057) * 1.15 >= 1.05 / (l + 0.05) ? DOT_DARK : DOT_LIGHT;
}
