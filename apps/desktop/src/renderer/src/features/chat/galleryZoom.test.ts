import { describe, expect, it } from 'vitest';
import { FIT, ZOOM_MAX, clampView, swipeStep, wheelScale, zoomAt } from './galleryZoom';

const picture = { width: 400, height: 300 };
const stage = { width: 800, height: 600 };

describe('galleryZoom', () => {
  it('keeps the scale between fitted and the most', () => {
    expect(clampView({ scale: 0.5, x: 0, y: 0 }, picture, stage).scale).toBe(1);
    expect(clampView({ scale: 9, x: 0, y: 0 }, picture, stage).scale).toBe(ZOOM_MAX);
  });

  it('centres a picture smaller than the stage and stops a bigger one at its edges', () => {
    expect(clampView({ scale: 1, x: 50, y: -20 }, picture, stage)).toEqual(FIT);
    // 400×300 at 4× is 1600×1200: 400px of room each way across, 300 up and down
    expect(clampView({ scale: 4, x: 999, y: -999 }, picture, stage)).toEqual({ scale: 4, x: 400, y: -300 });
  });

  it('zooms about a point, which stays put on screen', () => {
    const v = zoomAt(FIT, 2, { x: 100, y: 50 });
    expect(v).toEqual({ scale: 2, x: -100, y: -50 });
    // the picture point under (100, 50) before: (100 - 0) / 1 = 100; after: (100 - -100) / 2 = 100
    expect((100 - v.x) / v.scale).toBe(100);
    expect(zoomAt(v, 1)).toEqual({ scale: 1, x: -50, y: -25 });
  });

  it('turns a wheel into a zoom within range', () => {
    expect(wheelScale(1, -100)).toBeGreaterThan(2.5);
    expect(wheelScale(1, 100)).toBe(1);
    expect(wheelScale(5.9, -100)).toBe(ZOOM_MAX);
  });

  it('steps on a sideways drag of 48px or more', () => {
    expect(swipeStep(-60, 10)).toBe(1);
    expect(swipeStep(60, -5)).toBe(-1);
    expect(swipeStep(40, 0)).toBe(0);
    expect(swipeStep(60, 80)).toBe(0);
  });
});
