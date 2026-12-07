/**
 * The update dialog's header picture: one per release, bundled with the app so it shows offline
 * (`headers/<version>.dark.png` and `.light.png`, made by scripts/whats-new-header.mjs from a scene in
 * scripts/whats-new-headers/). A release without one gets a dithered horizon (chat-core whatsNewHeader.ts) in the same inks, with its
 * version over it. Both are AppuBot's dither: the 8×8 Bayer matrix on 2px dots, four inks from the ground up.
 */
import { HEADER_DOT, HEADER_H, HEADER_PALETTES, HEADER_W, fallbackHeaderPixels, fallbackTone, headerInk } from '@appubot/chat-core';

export { HEADER_DOT, HEADER_H, HEADER_PALETTES, HEADER_W, fallbackTone, headerInk };

const FILES = import.meta.glob<string>('./headers/*.png', { eager: true, query: '?url', import: 'default' });

/** The bundled picture for `version` in this scheme (or the other one if only that exists). */
export function headerPicture(version: string, dark: boolean, files: Record<string, string> = FILES): string | undefined {
  const at = (mode: 'dark' | 'light') => files[`./headers/${version}.${mode}.png`];
  return dark ? at('dark') ?? at('light') : at('light') ?? at('dark');
}

/** Draws the stand-in picture into `canvas` at one pixel per dot (shown scaled up, pixelated). */
export function drawFallbackHeader(canvas: HTMLCanvasElement, version: string, dark: boolean, w = HEADER_W, h = HEADER_H): void {
  const { cols, rows, rgba } = fallbackHeaderPixels(version, dark, w, h);
  canvas.width = cols;
  canvas.height = rows;
  const g = canvas.getContext('2d');
  if (!g) return;
  const img = g.createImageData(cols, rows);
  img.data.set(rgba);
  g.putImageData(img, 0, 0);
}
