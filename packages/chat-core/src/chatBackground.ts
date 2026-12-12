// The chat's background (Settings › Appearance › Chat background), shared by the desktop and the phone: landscapes
// painted in code (apps/desktop/scripts/make-chat-wallpapers.mjs) and bundled smooth, in a dark and a light version, or
// the person's own picture. Each app dithers them on its own grid of dots, by error diffusion (Atkinson) into a few
// colours each, so every dot stays one crisp square at any scale (one pixel per dot, scaled up with no smoothing). The
// picture is one image covering the whole window, and the chat shows its part of it (`placement`).
import { WALLPAPER_INKS } from './chatBackgroundInks';

export const WALLPAPERS = ['mountains', 'peaks', 'forest', 'ocean', 'dunes', 'city', 'aurora', 'hills'] as const;
export type Wallpaper = (typeof WALLPAPERS)[number];
/** what is behind the chat: nothing (the page, as before), a wallpaper, or the person's own picture */
export type ChatBackground = 'none' | Wallpaper | 'custom';
export const CHAT_BACKGROUNDS: readonly ChatBackground[] = ['none', ...WALLPAPERS, 'custom'];

export interface Size { width: number; height: number }
export interface Placement { x: number; y: number; width: number; height: number }

/**
 * Where a picture drawn to cover a window of `drawn` CSS px goes inside a pane whose top left corner sits at
 * `pane` in the window, now that the window is `window` px: still covering the whole window, centred on it, so the
 * pane is a view onto one picture that stays put when the pane moves or changes size. Snapped to device pixels.
 */
export function placement(drawn: Size, window: Size, pane: { left: number; top: number }, dpr: number): Placement {
  const s = Math.max(window.width / drawn.width, window.height / drawn.height);
  const width = drawn.width * s;
  const height = drawn.height * s;
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  return { x: snap((window.width - width) / 2 - pane.left), y: snap((window.height - height) / 2 - pane.top), width, height };
}

/** a dot's side in CSS px, rounded to whole device pixels */
export const BACKGROUND_DOT_PX = 2;
/** how many colours the person's own picture is dithered into (its own, picked from it) */
export const PICTURE_COLOURS = 8;

/**
 * Settings › Appearance › Dim, 0..100: how far the picture steps back behind the chat. Up to the default its light is
 * pressed into a range chat text reads over (toneMap: a dark scheme's picture kept dark, a light one's light) and it
 * keeps its colour; past the default the page's own colour also lies over it (`scrimAt`). At the default the replies'
 * text is 4.5:1 or more and muted text 3:1 or more over every colour of every wallpaper (wallpapers.test.ts).
 */
export const DIM_DEFAULT = 50;
/** at the default Dim, the brightest the dark scheme's picture gets and the darkest the light's (relative luminance) */
const DARK_BOUND = 0.06;
const LIGHT_BOUND = 0.48;
export const DIM_MIN = 0;
export const DIM_MAX = 90;

export type Rgb = readonly [number, number, number];
export function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const DECODE = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const encode = (v: number) => Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));

/** the luminance bound at a Dim: none at 0, moving to the readable bound at the default, and staying there */
export function toneBound(dim: number, dark: boolean): number {
  const t = Math.min(1, Math.max(0, dim / DIM_DEFAULT));
  return dark ? 1 + (DARK_BOUND - 1) * t : LIGHT_BOUND * t;
}

/** past the default Dim, how much of the page's own colour lies over the picture (0 up to the default) */
export function scrimAt(dim: number): number {
  return dim <= DIM_DEFAULT ? 0 : ((dim - DIM_DEFAULT) / (DIM_MAX - DIM_DEFAULT)) * 0.8;
}

/**
 * Press a colour's light under `bound` (dark) or over it (light), keeping its hue: what is well inside stays as it is,
 * and the rest is eased toward the bound (a soft knee) so a scene keeps its shading. Linear light in and out.
 */
function pressInto(r: number, g: number, b: number, dark: boolean, bound: number): [number, number, number] | null {
  const top = dark ? bound : 1 - bound;
  if (top >= 1) return null;
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const x = dark ? L : 1 - L;
  const knee = top * 0.6;
  if (x <= knee) return null;
  const k = (knee + (top - knee) * (1 - Math.exp(-(x - knee) / (top - knee)))) / x;
  return dark ? [r * k, g * k, b * k] : [1 - (1 - r) * k, 1 - (1 - g) * k, 1 - (1 - b) * k];
}

/** toneMap for one colour */
export function toneMapRgb(c: Rgb, dark: boolean, bound: number): Rgb {
  const p = pressInto(DECODE[c[0]]!, DECODE[c[1]]!, DECODE[c[2]]!, dark, bound);
  return p ? [encode(p[0]), encode(p[1]), encode(p[2])] : c;
}

/** Press a picture's light into the bound (pressInto), in place; a bound of 1 (dark) or 0 (light) leaves it. */
export function toneMap(rgba: Uint8ClampedArray, dark: boolean, bound: number): void {
  if (dark ? bound >= 1 : bound <= 0) return;
  for (let i = 0; i < rgba.length; i += 4) {
    const p = pressInto(DECODE[rgba[i]!]!, DECODE[rgba[i + 1]!]!, DECODE[rgba[i + 2]!]!, dark, bound);
    if (!p) continue;
    rgba[i] = encode(p[0]); rgba[i + 1] = encode(p[1]); rgba[i + 2] = encode(p[2]);
  }
}

/** the colours a wallpaper is dithered into, darkest first */
export function wallpaperInks(id: Wallpaper, dark: boolean): Rgb[] {
  return WALLPAPER_INKS[id][dark ? 'dark' : 'light'].map(rgbOf);
}

/** the colour of `palette` nearest (r, g, b), weighted for how eyes see red and blue ("redmean") */
function nearest(palette: readonly Rgb[], r: number, g: number, b: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let j = 0; j < palette.length; j++) {
    const p = palette[j]!;
    const rm = (r + p[0]) / 2;
    const d = (2 + rm / 256) * (r - p[0]) ** 2 + 4 * (g - p[1]) ** 2 + (2 + (255 - rm) / 256) * (b - p[2]) ** 2;
    if (d < bestD) { bestD = d; best = j; }
  }
  return best;
}

/**
 * Atkinson's error diffusion: each dot takes the palette colour nearest it, and an eighth of what it missed by goes to
 * each of six dots after it (two to the right, three below, one two rows down); the quarter left over keeps light and
 * dark areas clean. `rgba` is the picture at one pixel per dot (cols × rows); writes one RGBA word per dot to `out`.
 */
export function diffuse(rgba: Uint8ClampedArray, cols: number, rows: number, palette: readonly Rgb[], out: Uint32Array): void {
  const buf = new Float32Array(cols * rows * 3);
  for (let i = 0; i < cols * rows; i++) { buf[i * 3] = rgba[i * 4]!; buf[i * 3 + 1] = rgba[i * 4 + 1]!; buf[i * 3 + 2] = rgba[i * 4 + 2]!; }
  const words = palette.map(([r, g, b]) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0);
  const spread = (x: number, y: number, er: number, eg: number, eb: number) => {
    if (x < 0 || x >= cols || y >= rows) return;
    const k = (y * cols + x) * 3;
    buf[k] = buf[k]! + er; buf[k + 1] = buf[k + 1]! + eg; buf[k + 2] = buf[k + 2]! + eb;
  };
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = (y * cols + x) * 3;
      const r = buf[i]!, g = buf[i + 1]!, b = buf[i + 2]!;
      const j = nearest(palette, r, g, b);
      out[y * cols + x] = words[j]!;
      const p = palette[j]!;
      const er = (r - p[0]) / 8, eg = (g - p[1]) / 8, eb = (b - p[2]) / 8;
      spread(x + 1, y, er, eg, eb); spread(x + 2, y, er, eg, eb);
      spread(x - 1, y + 1, er, eg, eb); spread(x, y + 1, er, eg, eb); spread(x + 1, y + 1, er, eg, eb);
      spread(x, y + 2, er, eg, eb);
    }
  }
}

/** A deterministic random sequence in [0, 1) (mulberry32). */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** k colours that stand for a picture's pixels (k-means, seeded so a picture always gets the same), darkest first */
export function pictureInks(rgba: Uint8ClampedArray, k: number): Rgb[] {
  const step = Math.max(1, Math.floor(rgba.length / 4 / 6000));
  const px: Rgb[] = [];
  for (let i = 0; i < rgba.length; i += 4 * step) px.push([rgba[i]!, rgba[i + 1]!, rgba[i + 2]!]);
  if (!px.length) return [[0, 0, 0]];
  const r = seeded(1);
  const d2 = (a: Rgb, b: Rgb) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centres: [number, number, number][] = [[...px[Math.floor(r() * px.length)]!]];
  const dist = px.map((p) => d2(p, centres[0]!));
  while (centres.length < k) {
    const sum = dist.reduce((a, b) => a + b, 0);
    if (sum === 0) break;
    let t = r() * sum;
    let i = 0;
    while (t > dist[i]! && i < dist.length - 1) { t -= dist[i]!; i++; }
    const c: [number, number, number] = [...px[i]!];
    centres.push(c);
    for (let j = 0; j < px.length; j++) dist[j] = Math.min(dist[j]!, d2(px[j]!, c));
  }
  for (let round = 0; round < 16; round++) {
    const acc = centres.map(() => [0, 0, 0, 0]);
    for (const p of px) {
      let bi = 0;
      let bd = Infinity;
      for (let j = 0; j < centres.length; j++) { const d = d2(p, centres[j]!); if (d < bd) { bd = d; bi = j; } }
      const a = acc[bi]!;
      a[0]! += p[0]; a[1]! += p[1]; a[2]! += p[2]; a[3]! += 1;
    }
    acc.forEach((a, j) => { if (a[3]) centres[j] = [a[0]! / a[3]!, a[1]! / a[3]!, a[2]! / a[3]!]; });
  }
  const lum = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return centres.map((c) => c.map(Math.round) as unknown as Rgb).sort((a, b) => lum(a) - lum(b));
}
