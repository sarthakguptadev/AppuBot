import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import decodeWebp, { init as initWebp } from '@jsquash/webp/decode';
import { RELEASES, fallbackHeaderPixels } from '@appubot/chat-core';
import { HEADER_GROUND, HEADER_H, HEADER_MAX_BYTES, HEADER_W, headerPicture } from './headerArt';

const DIR = join(__dirname, 'headers');

/** how a picture's pixels read: mean lightness 0..255, mean colourfulness (max − min channel), and the share of each hue */
function look(rgba: ArrayLike<number>) {
  let light = 0;
  let chroma = 0;
  const hues = { purple: 0, pink: 0, orange: 0, amber: 0 };
  const n = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i]!; const g = rgba[i + 1]!; const b = rgba[i + 2]!;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    light += (r + g + b) / 3;
    chroma += max - min;
    if (max - min < 60) continue;
    const h = max === r ? (60 * (g - b)) / (max - min) : max === g ? 120 + (60 * (b - r)) / (max - min) : 240 + (60 * (r - g)) / (max - min);
    const hue = (h + 360) % 360;
    if (hue >= 260 && hue < 300) hues.purple++;
    else if (hue >= 300 && hue < 345) hues.pink++;
    else if (hue >= 345 || hue < 30) hues.orange++;
    else if (hue >= 30 && hue < 50) hues.amber++;
  }
  return { light: light / n, chroma: chroma / n, hues: Object.fromEntries(Object.entries(hues).map(([k, v]) => [k, v / n])) as typeof hues };
}

/** the gradient's hues each show (some share of the frame is that colour), and the frame is in colour on the whole */
function expectGradient(rgba: ArrayLike<number>, dark: boolean, what: string) {
  const { light, chroma, hues } = look(rgba);
  expect(chroma, what).toBeGreaterThan(24);
  for (const [hue, share] of Object.entries(hues)) expect(share, `${what}: ${hue}`).toBeGreaterThan(0.01);
  if (dark) expect(light, what).toBeLessThan(110);
  else expect(light, what).toBeGreaterThan(150);
}

describe('the update dialog header', () => {
  beforeAll(async () => {
    const wasm = createRequire(import.meta.url).resolve('@jsquash/webp/codec/dec/webp_dec.wasm');
    await initWebp(await WebAssembly.compile(readFileSync(wasm)));
  });

  it('takes the picture for the scheme, or the other one', () => {
    const files = { './headers/1.1.1.dark.webp': 'd', './headers/1.1.1.light.webp': 'l', './headers/2.2.2.dark.webp': 'd2' };
    expect(headerPicture('1.1.1', true, files)).toBe('d');
    expect(headerPicture('1.1.1', false, files)).toBe('l');
    expect(headerPicture('2.2.2', false, files)).toBe('d2');
    expect(headerPicture('3.3.3', true, files)).toBeUndefined();
  });

  it('draws the stand-in on the landing gradient, dark and light, at any size', () => {
    for (const dark of [true, false]) {
      const { cols, rows, rgba } = fallbackHeaderPixels('2026.1208.2', dark, HEADER_W, HEADER_H);
      expect([cols, rows, rgba.length]).toEqual([HEADER_W, HEADER_H, HEADER_W * HEADER_H * 4]);
      expectGradient(rgba, dark, dark ? 'dark' : 'light');
      const ground = HEADER_GROUND[dark ? 'dark' : 'light'];
      const top = [1, 3, 5].map((i) => parseInt(ground.slice(i, i + 2), 16));
      const at = (Math.round(HEADER_W * 0.4) + 2 * HEADER_W) * 4;
      for (let k = 0; k < 3; k++) expect(Math.abs(rgba[at + k]! - top[k]!), 'the top stays near the ground').toBeLessThan(40);
    }
    expect(fallbackHeaderPixels('1.1.1', true, HEADER_W * 2, HEADER_H * 2).rgba.length).toBe(HEADER_W * HEADER_H * 16);
  });

  it('bundles each picture as a small full-colour WebP at 2x on the gradient, in both schemes, for a release that exists', async () => {
    const files = readdirSync(DIR);
    const versions = new Set(RELEASES.map((r) => r.version));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const m = /^(.+)\.(dark|light)\.webp$/.exec(f);
      expect(m, f).not.toBeNull();
      expect(versions.has(m![1]!), f).toBe(true);
      expect(files, f).toContain(`${m![1]}.${m![2] === 'dark' ? 'light' : 'dark'}.webp`);
      const bytes = readFileSync(join(DIR, f));
      expect(bytes.length, f).toBeLessThanOrEqual(HEADER_MAX_BYTES);
      expect(bytes.toString('ascii', 0, 4) + bytes.toString('ascii', 8, 12), f).toBe('RIFFWEBP');
      const image = await decodeWebp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
      expect([image.width, image.height], f).toEqual([HEADER_W * 2, HEADER_H * 2]);
      expectGradient(image.data, m![2] === 'dark', f);
    }
  });
});
