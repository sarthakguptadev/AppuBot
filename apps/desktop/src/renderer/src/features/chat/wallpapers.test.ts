import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PALETTES } from '@appubot/theme';
import { DIM_DEFAULT, WALLPAPERS, diffuse, paletteOf, rgbOf, scrimAt, toneBound, toneMapRgb, wallpaperInks, type Rgb } from './wallpapers';

const channel = (c: number) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
const luminance = (c: readonly number[]) => 0.2126 * channel(c[0]!) + 0.7152 * channel(c[1]!) + 0.0722 * channel(c[2]!);
const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((v, i) => v * (1 - t) + b[i]! * t);
const contrast = (a: readonly number[], b: readonly number[]) => {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
const word = ([r, g, b]: Rgb) => ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
const flat = (cols: number, rows: number, at: (x: number, y: number) => Rgb) => {
  const rgba = new Uint8ClampedArray(cols * rows * 4);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) rgba.set([...at(x, y), 255], (y * cols + x) * 4);
  return rgba;
};

describe('dithering', () => {
  it('puts only palette colours down, and keeps a colour that is in the palette as it is', () => {
    const palette: Rgb[] = [[10, 10, 30], [120, 90, 60], [240, 230, 210]];
    const out = new Uint32Array(40 * 20);
    diffuse(flat(40, 20, () => [120, 90, 60]), 40, 20, palette, out);
    expect(new Set(out)).toEqual(new Set([word(palette[1]!)]));
    diffuse(flat(40, 20, (x) => [10 + 6 * x, 10 + 5 * x, 30 + 4 * x]), 40, 20, palette, out);
    for (const w of out) expect(palette.map(word)).toContain(w);
  });

  it('mixes two colours in proportion for a tone between them', () => {
    const palette: Rgb[] = [[0, 0, 0], [255, 255, 255]];
    const out = new Uint32Array(64 * 64);
    diffuse(flat(64, 64, () => [128, 128, 128]), 64, 64, palette, out);
    const white = out.filter((w) => w === word([255, 255, 255])).length / out.length;
    expect(white).toBeGreaterThan(0.4);
    expect(white).toBeLessThan(0.6);
  });

  it('finds a picture\'s own colours, the same each time, darkest first', () => {
    const rgba = flat(60, 30, (x) => (x < 20 ? [200, 40, 40] : x < 40 ? [20, 20, 120] : [230, 230, 200]));
    const a = paletteOf(rgba, 3);
    expect(a).toEqual(paletteOf(rgba, 3));
    expect(a).toEqual([[20, 20, 120], [200, 40, 40], [230, 230, 200]]);
  });
});

describe('the wallpapers', () => {
  it('each has a dark and a light picture, bundled small, and a few colours for each', () => {
    const dir = join(__dirname, 'wallpapers');
    const files = readdirSync(dir).filter((f) => f.endsWith('.webp'));
    for (const id of WALLPAPERS) {
      for (const scheme of ['dark', 'light'] as const) {
        const file = `${id}.${scheme}.webp`;
        expect(files).toContain(file);
        expect(statSync(join(dir, file)).size).toBeLessThan(400 * 1024);
        const inks = wallpaperInks(id, scheme === 'dark');
        expect(inks.length).toBeGreaterThanOrEqual(4);
        expect(inks.length).toBeLessThanOrEqual(10);
      }
    }
  });

  it('leaves the picture as it is at Dim 0, and steps it back further as Dim rises', () => {
    const snow: Rgb = [220, 228, 240];
    expect(toneMapRgb(snow, true, toneBound(0, true))).toEqual(snow);
    expect(luminance(toneMapRgb(snow, true, toneBound(25, true)))).toBeGreaterThan(luminance(toneMapRgb(snow, true, toneBound(50, true))));
    expect(scrimAt(DIM_DEFAULT)).toBe(0);
    expect(scrimAt(90)).toBeGreaterThan(scrimAt(70));
  });

  it('keeps chat text readable over every colour of every wallpaper at the default Dim, in every built-in theme', () => {
    for (const palette of PALETTES) {
      for (const dark of [true, false]) {
        const scheme = dark ? palette.dark : palette.light;
        const page = rgbOf(scheme.page);
        const ink = rgbOf(scheme.ink);
        for (const id of WALLPAPERS) {
          for (const colour of wallpaperInks(id, dark)) {
            const c = toneMapRgb(colour, dark, toneBound(DIM_DEFAULT, dark));
            const under = mix(c, page, scrimAt(DIM_DEFAULT));
            // replies (--ab-fg-2, the ink at 76–78%) and muted text (--ab-muted, the ink at 58–60%)
            expect(contrast(mix(under, ink, 0.76), under), `${palette.id} ${dark ? 'dark' : 'light'} ${id} ${c}`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(mix(under, ink, 0.58), under), `${palette.id} ${dark ? 'dark' : 'light'} ${id} ${c} muted`).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });
});
