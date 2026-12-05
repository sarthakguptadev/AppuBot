import { describe, expect, it } from 'vitest';
import { BAR_CAP, NONE, areaSampler, barBoxes, barsSampler, dotCell, dotOn, ink, ringSampler, shareSampler, snapOffset } from './dither';

/** what a sample is: none, or its ink and level */
const read = (s: number) => (s < 0 ? null : { ink: Math.floor(s), level: +(s - Math.floor(s)).toFixed(3) });

describe('Home charts: dots on the device grid', () => {
  it('makes every dot a whole number of device pixels, 2 CSS px at 100%', () => {
    expect([1, 1.25, 1.5, 1.75, 2, 3].map((dpr) => dotCell(dpr))).toEqual([2, 3, 3, 4, 4, 6]);
    expect(dotCell(0)).toBe(2);
    expect(dotCell(Number.NaN)).toBe(2);
  });
  it('moves a box onto the device grid by less than a device pixel', () => {
    expect(snapOffset(100.4, 1.25) * 1.25 + 100.4 * 1.25).toBeCloseTo(Math.round(100.4 * 1.25), 9);
    expect(Math.abs(snapOffset(33.3, 1.5) * 1.5)).toBeLessThanOrEqual(0.5);
    expect(snapOffset(80, 1.25)).toBe(0);
  });
  it('lights as many dots as the level asks, evenly, and every dot at a full level', () => {
    const lit = (level: number) => { let n = 0; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (dotOn(ink(1, level), c, r)) n++; return n; };
    expect(lit(0.25)).toBe(16);
    expect(lit(0.5)).toBe(32);
    expect(lit(1)).toBe(64);
    expect(dotOn(NONE, 0, 0)).toBe(false);
    expect(ink(0, 0)).toBe(NONE);
  });
});

describe('Home charts: shapes', () => {
  it('sizes bars to the tallest, with room between them and none for nothing', () => {
    const boxes = barBoxes({ width: 100, height: 50, values: [0, 5, 10, 2.5] });
    expect(boxes.map((b) => b.h)).toEqual([0, 25, 50, 12.5]);
    expect(boxes.every((b) => b.w <= 25 - 4)).toBe(true);
  });
  it('draws a bar as a solid cap over a body thinning toward the axis, the picked one in orange and denser', () => {
    const s = barsSampler({ width: 40, height: 100, values: [10, 10], picked: 1, grow: 1 });
    expect(read(s(10, 0.5))).toEqual({ ink: 1, level: 0.999 });
    expect(read(s(30, 0.5))).toEqual({ ink: 0, level: 0.999 });
    const plainTop = read(s(10, BAR_CAP + 1))!.level, plainLow = read(s(10, 90))!.level;
    expect(plainTop).toBeGreaterThan(plainLow);
    expect(read(s(30, 50))!.level).toBeGreaterThan(read(s(10, 50))!.level);
    // between the bars, nothing; the axis, a faint line
    expect(s(20, 50)).toBe(NONE);
    expect(read(s(20, 99.5))?.ink).toBe(1);
  });
  it('grows bars from the axis while drawing in', () => {
    const half = barsSampler({ width: 20, height: 100, values: [10], picked: -1, grow: 0.5 });
    expect(half(10, 30)).toBe(NONE);
    expect(read(half(10, 51))?.level).toBe(0.999);
  });
  it('fills an area under its curve with a line along the top', () => {
    const s = areaSampler({ width: 100, height: 50, values: [0, 10], headroom: 0, line: 2, grow: 1 });
    expect(s(99, 0.5)).not.toBe(NONE);
    expect(s(1, 20)).toBe(NONE);
    expect(read(s(99, 1))).toEqual({ ink: 0, level: 0.999 });
  });
  it('fills a ring clockwise from the top up to its value, the rest a faint track', () => {
    const s = ringSampler({ size: 100, band: 10, value: 0.25, grow: 1 });
    expect(read(s(60, 3))?.ink).toBe(0);
    expect(read(s(40, 3))).toEqual({ ink: 1, level: 0.22 });
    expect(s(50, 50)).toBe(NONE);
    expect(s(2, 2)).toBe(NONE);
  });
  it('splits a share bar by share, the first part orange', () => {
    const s = shareSampler(100, 8, [3, 1], 1);
    expect(read(s(10, 4))?.ink).toBe(0);
    expect(read(s(90, 4))?.ink).toBe(1);
    expect(s(75.5, 4)).toBe(NONE);
  });
});
