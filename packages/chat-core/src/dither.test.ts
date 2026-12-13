import { describe, expect, it } from 'vitest';
import { BAYER8, hashCell } from './dither';

describe('the 8×8 ordered matrix', () => {
  it('holds every threshold 0..63 once', () => {
    expect(BAYER8).toHaveLength(64);
    expect([...BAYER8].sort((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, i) => i));
  });

  it('starts with the usual corner and alternates finely', () => {
    expect([BAYER8[0], BAYER8[1], BAYER8[8], BAYER8[9]]).toEqual([0, 32, 48, 16]);
    // the 32 smallest thresholds make a checkerboard: half a level lights every other dot
    for (let i = 0; i < 64; i++) expect(BAYER8[i]! < 32).toBe(((i & 7) + (i >> 3)) % 2 === 0);
  });
});

describe('the cell hash', () => {
  it('is in [0, 1) and the same for the same cell', () => {
    for (let i = -300; i < 300; i++) {
      const v = hashCell(i, i * 7 - 3, i * 13 + 5);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      expect(hashCell(i, i * 7 - 3, i * 13 + 5)).toBe(v);
    }
  });

  it('spreads evenly over [0, 1)', () => {
    const buckets = new Array<number>(10).fill(0);
    const n = 64 * 64 * 4;
    for (let x = 0; x < 64; x++) for (let y = 0; y < 64; y++) for (let z = 0; z < 4; z++) buckets[Math.floor(hashCell(x, y, z) * 10)]! += 1;
    for (const b of buckets) expect(Math.abs(b - n / 10)).toBeLessThan(n / 10 * 0.08);
  });

  it('tells neighbours and swapped coordinates apart', () => {
    let same = 0;
    let near = 0;
    for (let x = 0; x < 50; x++) {
      for (let y = 0; y < 50; y++) {
        const v = hashCell(x, y, 3);
        if (v === hashCell(y, x, 3) && x !== y) same++;
        if (Math.abs(v - hashCell(x + 1, y, 3)) < 0.01) near++;
        if (Math.abs(v - hashCell(x, y, 4)) < 0.01) near++;
      }
    }
    expect(same).toBe(0);
    // about 2% of unrelated pairs land within 0.01 of each other by chance
    expect(near).toBeLessThan(5000 * 0.04);
  });

  it('flips about half its bits for a step of one', () => {
    let flipped = 0;
    let pairs = 0;
    for (let x = -40; x < 40; x++) {
      for (let y = -40; y < 40; y++) {
        const a = Math.floor(hashCell(x, y, 9) * 4294967296);
        const b = Math.floor(hashCell(x, y + 1, 9) * 4294967296);
        let d = (a ^ b) >>> 0;
        while (d) { flipped += d & 1; d >>>= 1; }
        pairs++;
      }
    }
    expect(flipped / pairs).toBeGreaterThan(15);
    expect(flipped / pairs).toBeLessThan(17);
  });
});
