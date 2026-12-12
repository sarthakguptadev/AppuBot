/**
 * The update dialog's header picture: one per release, bundled with the app so it shows offline
 * (`headers/<version>.dark.webp` and `.light.webp`, made by scripts/whats-new-header.mjs from a scene in
 * scripts/whats-new-headers/). All of them sit on the appu.bot landing hero's grainy glow; a release without one gets
 * that ground alone (chat-core whatsNewHeader.ts), with its version over it.
 */
import { HEADER_GROUND, HEADER_H, HEADER_INK, HEADER_MAX_BYTES, HEADER_W, fallbackHeaderPixels } from '@appubot/chat-core';

export { HEADER_GROUND, HEADER_H, HEADER_INK, HEADER_MAX_BYTES, HEADER_W };

const FILES = import.meta.glob<string>('./headers/*.webp', { eager: true, query: '?url', import: 'default' });

/** The bundled picture for `version` in this scheme (or the other one if only that exists). */
export function headerPicture(version: string, dark: boolean, files: Record<string, string> = FILES): string | undefined {
  const at = (mode: 'dark' | 'light') => files[`./headers/${version}.${mode}.webp`];
  return dark ? at('dark') ?? at('light') : at('light') ?? at('dark');
}

/** Draws the stand-in picture into `canvas` at 2x (shown scaled to the header). */
export function drawFallbackHeader(canvas: HTMLCanvasElement, version: string, dark: boolean): void {
  const { cols, rows, rgba } = fallbackHeaderPixels(version, dark, HEADER_W * 2, HEADER_H * 2);
  canvas.width = cols;
  canvas.height = rows;
  const g = canvas.getContext('2d');
  if (!g) return;
  const img = g.createImageData(cols, rows);
  img.data.set(rgba);
  g.putImageData(img, 0, 0);
}
