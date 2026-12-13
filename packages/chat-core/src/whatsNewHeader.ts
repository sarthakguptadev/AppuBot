// The update dialog's header picture, the parts the desktop and the phone share: its size, its file budget, and the
// stand-in a release without a picture of its own gets. Every header sits on the appu.bot landing hero's ground: the
// four colours of its glow (purple, pink, orange, amber), the warm ribbon of light across it and film grain over both,
// on near-black in the dark scheme and near-white in the light one (the desktop's scripts/whats-new-headers/theme.css
// draws the same for the pictures).
import { hashCell } from './dither';

/** the header at 1x: the dialog's width less its 12px inset, and the height the pictures are drawn for */
export const HEADER_W = 496;
export const HEADER_H = 232;
/** the most one picture (one scheme, WebP at 2x) may weigh */
export const HEADER_MAX_BYTES = 64 * 1024;

type Rgb = readonly [number, number, number];

/** the ground under the glow, per scheme */
export const HEADER_GROUND: { dark: string; light: string } = { dark: '#08090b', light: '#fdfcfb' };
/** the version's colour on the stand-in, per scheme */
export const HEADER_INK: { dark: string; light: string } = { dark: '#ffffff', light: '#141414' };

/** the glow's blobs, bottom first: centre and radii as shares of the header, colour, and its strength per scheme */
const GLOW: readonly { cx: number; cy: number; rx: number; ry: number; rgb: Rgb; dark: number; light: number }[] = [
  { cx: 0.9, cy: 0.36, rx: 0.4, ry: 0.46, rgb: [255, 176, 46], dark: 0.38, light: 0.38 },
  { cx: 0.72, cy: 0.58, rx: 0.44, ry: 0.5, rgb: [255, 122, 31], dark: 0.4, light: 0.36 },
  { cx: 0.3, cy: 0.62, rx: 0.44, ry: 0.5, rgb: [255, 79, 168], dark: 0.42, light: 0.36 },
  { cx: 0.12, cy: 0.42, rx: 0.42, ry: 0.46, rgb: [196, 91, 255], dark: 0.5, light: 0.42 },
];

/** the ribbon's path on the landing's 1440×900 page, and its colours from its lower left to its upper right */
const RIBBON_PATH = [[-260, 860], [140, 700], [420, 560], [720, 650], [1020, 740], [1180, 560], [1250, 300], [1320, 40], [1380, -40], [1700, -160]] as const;
const RIBBON_STOPS: readonly [number, Rgb][] = [[0, [109, 60, 255]], [0.32, [255, 79, 168]], [0.58, [255, 122, 31]], [0.8, [255, 176, 46]], [1, [255, 79, 168]]];
/** the ribbon's three strokes: width and blur on the 1440×900 page, strength, and a colour of its own for the hot core */
const RIBBON_STROKES: readonly { width: number; blur: number; alpha: number; rgb?: Rgb }[] = [
  { width: 230, blur: 60, alpha: 0.95 },
  { width: 120, blur: 22, alpha: 1 },
  { width: 22, blur: 10, alpha: 0.7, rgb: [255, 226, 184] },
];

const hex = (h: string): Rgb => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;

/** the ribbon's path as short straight pieces, in header px (the page covers the header, centred, as the landing's does) */
const ribbon = (() => {
  const s = Math.max(HEADER_W / 1440, HEADER_H / 900);
  const ox = (HEADER_W - 1440 * s) / 2;
  const oy = (HEADER_H - 900 * s) / 2;
  const at = (p: readonly number[]) => [ox + p[0]! * s, oy + p[1]! * s] as const;
  const pts: (readonly [number, number])[] = [];
  for (let k = 0; k + 3 < RIBBON_PATH.length; k += 3) {
    const [a, b, c, d] = [RIBBON_PATH[k]!, RIBBON_PATH[k + 1]!, RIBBON_PATH[k + 2]!, RIBBON_PATH[k + 3]!].map(at);
    for (let i = k === 0 ? 0 : 1; i <= 24; i++) {
      const t = i / 24;
      const u = 1 - t;
      pts.push([u * u * u * a![0] + 3 * u * u * t * b![0] + 3 * u * t * t * c![0] + t * t * t * d![0], u * u * u * a![1] + 3 * u * u * t * b![1] + 3 * u * t * t * c![1] + t * t * t * d![1]]);
    }
  }
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { pts, s, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] as const };
})();

function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}

/** the colour of the ribbon's gradient at (x, y): across its box, from the lower left corner to the upper right */
function ribbonColour(x: number, y: number): Rgb {
  const [x0, y0, x1, y1] = ribbon.box;
  const t = Math.min(1, Math.max(0, ((x - x0) / (x1 - x0) + (y1 - y) / (y1 - y0)) / 2));
  for (let i = 1; i < RIBBON_STOPS.length; i++) {
    const [o, c] = RIBBON_STOPS[i]!;
    const [po, pc] = RIBBON_STOPS[i - 1]!;
    if (t <= o) {
      const k = (t - po) / (o - po);
      return [pc[0] + (c[0] - pc[0]) * k, pc[1] + (c[1] - pc[1]) * k, pc[2] + (c[2] - pc[2]) * k];
    }
  }
  return RIBBON_STOPS[RIBBON_STOPS.length - 1]![1];
}

function distanceToRibbon(x: number, y: number): number {
  let best = Infinity;
  const { pts } = ribbon;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!;
    const [bx, by] = pts[i]!;
    const vx = bx - ax;
    const vy = by - ay;
    const t = Math.min(1, Math.max(0, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy)));
    const d = Math.hypot(x - ax - vx * t, y - ay - vy * t);
    if (d < best) best = d;
  }
  return best;
}

/** the ground, glow and ribbon at (x, y) in header px, before the grain */
function lightAt(x: number, y: number, dark: boolean, ground: Rgb): Rgb {
  let r = ground[0];
  let g = ground[1];
  let b = ground[2];
  const over = (c: Rgb, a: number) => {
    if (a <= 0) return;
    const k = Math.min(1, a);
    r += (c[0] - r) * k; g += (c[1] - g) * k; b += (c[2] - b) * k;
  };
  for (const blob of GLOW) {
    const t = Math.hypot((x / HEADER_W - blob.cx) / blob.rx, (y / HEADER_H - blob.cy) / blob.ry);
    over(blob.rgb, (dark ? blob.dark : blob.light) * (1 - t / 0.7));
  }
  const d = distanceToRibbon(x, y);
  const colour = ribbonColour(x, y);
  for (const stroke of RIBBON_STROKES) {
    const half = (stroke.width * ribbon.s) / 2;
    const blur = stroke.blur * ribbon.s * Math.SQRT2;
    over(stroke.rgb ?? colour, stroke.alpha * 0.5 * (erf((d + half) / blur) - erf((d - half) / blur)));
  }
  return [r, g, b];
}

/** the light is smooth, so it's worked out every STEP header px and blended between; only the grain is per pixel */
const STEP = 4;

/**
 * The stand-in picture (RGBA, `cols` × `rows` pixels spanning the whole header): the ground, its glow, the ribbon of
 * light and grain laid over them (an overlay, as the landing's). The desktop draws it at 2x, the phone at 1x.
 */
export function fallbackHeaderPixels(version: string, dark: boolean, cols = HEADER_W, rows = HEADER_H): { cols: number; rows: number; rgba: Uint8ClampedArray } {
  const ground = hex(dark ? HEADER_GROUND.dark : HEADER_GROUND.light);
  const gw = Math.ceil(HEADER_W / STEP) + 1;
  const gh = Math.ceil(HEADER_H / STEP) + 1;
  const grid = new Float32Array(gw * gh * 3);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) grid.set(lightAt(i * STEP, j * STEP, dark, ground), (j * gw + i) * 3);
  }
  let seed = 7;
  for (const c of version) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) | 0;
  const strength = dark ? 0.6 : 0.5;
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  for (let row = 0; row < rows; row++) {
    const gy = Math.min(gh - 1.001, (((row + 0.5) * HEADER_H) / rows) / STEP);
    const j = Math.floor(gy);
    const fy = gy - j;
    for (let col = 0; col < cols; col++) {
      const gx = Math.min(gw - 1.001, (((col + 0.5) * HEADER_W) / cols) / STEP);
      const i0 = Math.floor(gx);
      const fx = gx - i0;
      const n = 0.5 + (hashCell(col, row, seed) - 0.5) * 0.36;
      const o = (row * cols + col) * 4;
      for (let k = 0; k < 3; k++) {
        const a = (j * gw + i0) * 3 + k;
        const top = grid[a]! + (grid[a + 3]! - grid[a]!) * fx;
        const bottom = grid[a + gw * 3]! + (grid[a + gw * 3 + 3]! - grid[a + gw * 3]!) * fx;
        const v = (top + (bottom - top) * fy) / 255;
        const lay = v < 0.5 ? 2 * v * n : 1 - 2 * (1 - v) * (1 - n);
        rgba[o + k] = (v + (lay - v) * strength) * 255;
      }
      rgba[o + 3] = 255;
    }
  }
  return { cols, rows, rgba };
}
