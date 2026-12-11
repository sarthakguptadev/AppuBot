import { describe, expect, it } from 'vitest';
import { GLIDE, cameraWay, timing } from './geometry';

const view = { w: 1000, h: 600 };
const centre = (c: { x: number; y: number; zoom: number }) => ({ x: (view.w / 2 - c.x) / c.zoom, y: (view.h / 2 - c.y) / c.zoom });

describe('camera glides', () => {
  it('times a glide on its curve, from 0 to 1 and always onward', () => {
    for (const how of ['step', 'flight'] as const) {
      const f = timing(GLIDE[how].curve);
      expect(f(0)).toBe(0);
      expect(f(1)).toBe(1);
      let last = 0;
      for (let t = 0.05; t < 1; t += 0.05) { expect(f(t)).toBeGreaterThanOrEqual(last); last = f(t); }
    }
    expect(timing(GLIDE.step.curve)(0.5)).toBeGreaterThan(0.8);
  });
  it('starts and ends where asked, and pulls out to cover a long way', () => {
    const a = { x: 0, y: 0, zoom: 1 };
    const b = { x: -4000, y: 0, zoom: 1 };
    const way = cameraWay(a, b, view);
    expect(way(0).zoom).toBeCloseTo(1);
    expect(centre(way(0)).x).toBeCloseTo(centre(a).x);
    expect(way(1)).toEqual(b);
    expect(way(0.5).zoom).toBeLessThan(0.5);
    expect(centre(way(0.5)).x).toBeCloseTo((centre(a).x + centre(b).x) / 2, 0);
  });
  it('only zooms when the centre stays put', () => {
    const way = cameraWay({ x: 0, y: 0, zoom: 1 }, { x: -500, y: -300, zoom: 2 }, view);
    expect(centre(way(0.5))).toEqual({ x: expect.closeTo(500, 3), y: expect.closeTo(300, 3) });
    expect(way(0.5).zoom).toBeCloseTo(Math.SQRT2, 3);
  });
});
