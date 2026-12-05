import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RELEASES } from '@appubot/chat-core';
import { HEADER_DOT, HEADER_H, HEADER_PALETTES, HEADER_W, fallbackTone, headerInk, headerPicture } from './headerArt';

const DIR = join(__dirname, 'headers');

describe('the update dialog header', () => {
  it('takes the picture for the scheme, or the other one', () => {
    const files = { './headers/1.1.1.dark.png': 'd', './headers/1.1.1.light.png': 'l', './headers/2.2.2.dark.png': 'd2' };
    expect(headerPicture('1.1.1', true, files)).toBe('d');
    expect(headerPicture('1.1.1', false, files)).toBe('l');
    expect(headerPicture('2.2.2', false, files)).toBe('d2');
    expect(headerPicture('3.3.3', true, files)).toBeUndefined();
  });

  it('dithers a tone between the two inks nearest it', () => {
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        expect(headerInk(0, col, row)).toBe(0);
        expect(headerInk(1, col, row)).toBe(3);
        expect(headerInk(2 / 3, col, row)).toBe(2);
        expect([1, 2]).toContain(headerInk(0.5, col, row));
      }
    }
  });

  it('draws the stand-in as a lit edge at the bottom and an empty sky', () => {
    expect(fallbackTone(HEADER_W / 2, HEADER_H - 2, HEADER_W, HEADER_H, 1)).toBe(0);
    expect(fallbackTone(HEADER_W / 2, HEADER_H - 34 + 0.5, HEADER_W, HEADER_H, 1)).toBeGreaterThan(0.9);
    let sky = 0;
    for (let y = 0; y < 100; y += HEADER_DOT) for (let x = 0; x < HEADER_W; x += HEADER_DOT) if (fallbackTone(x, y, HEADER_W, HEADER_H, 1) > 0) sky++;
    expect(sky).toBeLessThan(80);
  });

  it('bundles each picture as a small 2-bit PNG at 2x in both schemes, for a release that exists', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.png'));
    const versions = new Set(RELEASES.map((r) => r.version));
    for (const f of files) {
      const m = /^(.+)\.(dark|light)\.png$/.exec(f);
      expect(m, f).not.toBeNull();
      expect(versions.has(m![1]!), f).toBe(true);
      expect(files, f).toContain(`${m![1]}.${m![2] === 'dark' ? 'light' : 'dark'}.png`);
      const png = readFileSync(join(DIR, f));
      expect(png.readUInt32BE(16), f).toBe(HEADER_W * 2);
      expect(png.readUInt32BE(20), f).toBe(HEADER_H * 2);
      expect(png[24], f).toBe(2);
      expect(png[25], f).toBe(3);
      expect(png.length, f).toBeLessThan(24 * 1024);
      const plte = png.indexOf('PLTE');
      const inks = Array.from({ length: 4 }, (_, i) => '#' + [...png.subarray(plte + 4 + i * 3, plte + 7 + i * 3)].map((b) => b.toString(16).padStart(2, '0')).join(''));
      expect(inks, f).toEqual([...HEADER_PALETTES[m![2] as 'dark' | 'light']]);
    }
  });
});
