/**
 * The update dialog's header picture: one per release, bundled with the app so it shows offline
 * (`headers/<version>.dark.png` and `.light.png`, made by scripts/whats-new-header.mjs from a scene in
 * scripts/whats-new-headers/). A release without one gets a dithered horizon drawn here in the same inks, with its
 * version over it. Both are AppuBot's dither: the 8×8 Bayer matrix on 2px dots, four inks from the ground up.
 */
import { BAYER8, hash3 } from '../chat/ditherField';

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

const FILES = import.meta.glob<string>('./headers/*.png', { eager: true, query: '?url', import: 'default' });

/** The bundled picture for `version` in this scheme (or the other one if only that exists). */
export function headerPicture(version: string, dark: boolean, files: Record<string, string> = FILES): string | undefined {
  const at = (mode: 'dark' | 'light') => files[`./headers/${version}.${mode}.png`];
  return dark ? at('dark') ?? at('light') : at('light') ?? at('dark');
}

/** A tone 0..1 at dot (col, row) as an ink 0..3: between the two inks nearest, by the matrix. */
export function headerInk(tone: number, col: number, row: number): number {
  const t = Math.min(1, Math.max(0, tone)) * 3;
  const low = Math.min(2, Math.floor(t));
  return low + (t - low > (BAYER8[((row & 7) << 3) | (col & 7)]! + 0.5) / 64 ? 1 : 0);
}

/** a version as a number, so each release without a picture gets its own stars */
function seedOf(version: string): number {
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

/** Draws the stand-in picture into `canvas` at one pixel per dot (shown scaled up, pixelated). */
export function drawFallbackHeader(canvas: HTMLCanvasElement, version: string, dark: boolean, w = HEADER_W, h = HEADER_H): void {
  const cols = Math.round(w / HEADER_DOT);
  const rows = Math.round(h / HEADER_DOT);
  canvas.width = cols;
  canvas.height = rows;
  const g = canvas.getContext('2d');
  if (!g) return;
  const inks = (dark ? HEADER_PALETTES.dark : HEADER_PALETTES.light).map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  const img = g.createImageData(cols, rows);
  const seed = seedOf(version);
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const tone = fallbackTone((col + 0.5) * HEADER_DOT, (row + 0.5) * HEADER_DOT, w, h, seed);
      const [r, gr, b] = inks[headerInk(tone, col, row)]!;
      const i = (row * cols + col) * 4;
      img.data[i] = r!; img.data[i + 1] = gr!; img.data[i + 2] = b!; img.data[i + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
}
