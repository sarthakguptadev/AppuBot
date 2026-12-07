// The update dialog's header picture, the parts the desktop and the phone share: its size, its four inks, and the
// stand-in a release without a picture of its own gets (a dithered horizon in the same inks). AppuBot's dither: the
// 8×8 Bayer matrix on 2px dots, four inks from the ground up.
import { BAYER8, hash3 } from './dither';

/** the header at 1x: the dialog's width less its 12px inset, and the height the pictures are drawn for */
export const HEADER_W = 496;
export const HEADER_H = 232;
/** one dot, in CSS px */
export const HEADER_DOT = 2;

/** inks, darkest tone first (ground, dim, orange, bright); the script draws the pictures in the same four */
export const HEADER_PALETTES = {
  dark: ['#15110e', '#3a2a20', '#ff7a1f', '#ffe7d3'],
  light: ['#fbf3eb', '#f1d9c4', '#ff7a1f', '#2a1a10'],
} as const;

/** A tone 0..1 at dot (col, row) as an ink 0..3: between the two inks nearest, by the matrix. */
export function headerInk(tone: number, col: number, row: number): number {
  const t = Math.min(1, Math.max(0, tone)) * 3;
  const low = Math.min(2, Math.floor(t));
  return low + (t - low > (BAYER8[((row & 7) << 3) | (col & 7)]! + 0.5) / 64 ? 1 : 0);
}

/** a version as a number, so each release without a picture gets its own stars */
export function headerSeed(version: string): number {
  let h = 7;
  for (const c of version) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return h;
}

/**
 * The tone of the stand-in picture at (x, y) in a w×h header: a planet's lit edge rising from the bottom, haze over
 * it, and a few stars.
 */
export function fallbackTone(x: number, y: number, w: number, h: number, seed: number): number {
  const r = w * 1.25;
  const d = Math.hypot(x - w / 2, y - (h - 34 + r)) - r;
  if (d < -8) return 0;
  if (d <= 0) return 0.34 + 0.66 * ((d + 8) / 8);
  if (d < 70) {
    const k = 1 - d / 70;
    return 0.42 * k * k;
  }
  const star = hash3(Math.floor(x / HEADER_DOT), Math.floor(y / HEADER_DOT), seed);
  return star > 0.9986 ? (star > 0.9995 ? 1 : 0.67) : 0;
}

/** The stand-in picture at one pixel per dot (RGBA, `cols` × `rows`), to be shown scaled up with no smoothing. */
export function fallbackHeaderPixels(version: string, dark: boolean, w = HEADER_W, h = HEADER_H): { cols: number; rows: number; rgba: Uint8ClampedArray } {
  const cols = Math.round(w / HEADER_DOT);
  const rows = Math.round(h / HEADER_DOT);
  const inks = (dark ? HEADER_PALETTES.dark : HEADER_PALETTES.light).map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  const seed = headerSeed(version);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const tone = fallbackTone((col + 0.5) * HEADER_DOT, (row + 0.5) * HEADER_DOT, w, h, seed);
      const [r, g, b] = inks[headerInk(tone, col, row)]!;
      const i = (row * cols + col) * 4;
      rgba[i] = r!; rgba[i + 1] = g!; rgba[i + 2] = b!; rgba[i + 3] = 255;
    }
  }
  return { cols, rows, rgba };
}
