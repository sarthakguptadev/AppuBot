import { describe, expect, it } from 'vitest';
import {
  CALM_FLOOR, DOT_FLOOR, DOT_PEAK, LOOKS, LOOK_BLEND_MS, LOOK_HOLD_MS, RING_MIN, RIPPLE_LIFE_MS, RIPPLE_REACH_PX,
  calmAt, coverOf, crestRadius, ditherOn, bayerThreshold, dotShare, gradientNoise3, inkOf, lookAt, readLook, ringShare,
  rippleAt,
} from './dotField';

/** how many of an 8×8 tile's dots are on at a level */
const litIn = (level: number, offCol = 0, offRow = 0) => {
  let n = 0;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) if (ditherOn(level, col + offCol, row + offRow)) n++;
  return n;
};

describe('the noise under the blooms', () => {
  it('stays within -1..1, is 0 on its grid and moves smoothly', () => {
    for (let i = 0; i < 2000; i++) {
      const v = gradientNoise3(i * 0.173, i * 0.071 - 9, i * 0.013);
      expect(v).toBeGreaterThanOrEqual(-1);
      expect(v).toBeLessThanOrEqual(1);
    }
    expect(gradientNoise3(4, -7, 2)).toBe(0);
    expect(Math.abs(gradientNoise3(3.25, 4.5, 0.75) - gradientNoise3(3.251, 4.5, 0.75))).toBeLessThan(0.01);
    expect(Math.abs(gradientNoise3(3.25, 4.5, 0.75) - gradientNoise3(3.25, 4.5, 0.751))).toBeLessThan(0.01);
  });

  it('has hills and hollows, not a flat plain', () => {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < 4000; i++) {
      const v = gradientNoise3((i % 63) * 0.37, Math.floor(i / 63) * 0.41, 0.5);
      if (v < -0.25) lo++;
      if (v > 0.25) hi++;
    }
    expect(lo).toBeGreaterThan(200);
    expect(hi).toBeGreaterThan(200);
  });
});

describe('the looks', () => {
  it('has a few, each giving bloom and swell within 0..1', () => {
    expect(LOOKS.length).toBeGreaterThanOrEqual(3);
    const out = new Float64Array(2);
    for (const look of LOOKS) {
      for (let i = 0; i < 300; i++) {
        readLook(look, i * 17, i * 11, 640, 400, 500 + i * 0.4, out);
        for (const v of out) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('drifts: the same spot changes as time passes', () => {
    const a = new Float64Array(2);
    const b = new Float64Array(2);
    let moved = 0;
    for (let i = 0; i < 50; i++) {
      readLook(LOOKS[0]!, i * 40, 200, 640, 400, 100, a);
      readLook(LOOKS[0]!, i * 40, 200, 640, 400, 104, b);
      if (Math.abs(a[0]! - b[0]!) > 0.02 || Math.abs(a[1]! - b[1]!) > 0.02) moved++;
    }
    expect(moved).toBeGreaterThan(40);
  });

  it('ring swells travel out from the middle: spots equally far from it rise and fall together', () => {
    const ring = LOOKS.find((l) => l.swell.kind === 'ring')!;
    expect(ring?.swell.kind).toBe('ring');
    const out = new Float64Array(2);
    const s = (x: number, y: number, t: number) => {
      readLook(ring, x, y, 500, 500, t, out);
      return out[1]!;
    };
    const half = ring.swell.gap / 2;
    let together = 0;
    let apart = 0;
    for (let i = 0; i < 200; i++) {
      const t = 40 + i * 0.37;
      together += Math.abs(s(700, 500, t) - s(500, 300, t));
      apart += Math.abs(s(700, 500, t) - s(500, 300 - half, t));
    }
    // the bands bend through the blooms, so "together" is close, not exact
    expect(together / 200).toBeLessThan(0.3);
    expect(apart).toBeGreaterThan(2 * together);
  });

  it('holds each look, then blends into the next and cycles round', () => {
    expect(lookAt(0, 0)).toMatchObject({ now: LOOKS[0], next: LOOKS[1], blend: 0 });
    expect(lookAt(0, LOOK_HOLD_MS - LOOK_BLEND_MS - 1).blend).toBe(0);
    const mid = lookAt(0, LOOK_HOLD_MS - LOOK_BLEND_MS / 2).blend;
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.7);
    expect(lookAt(0, LOOK_HOLD_MS - 1).blend).toBeGreaterThan(0.99);
    expect(lookAt(0, LOOK_HOLD_MS).now).toBe(LOOKS[1]);
    expect(lookAt(2, LOOK_HOLD_MS * LOOKS.length).now).toBe(LOOKS[2]);
    expect(lookAt(LOOKS.length - 1, 0).next).toBe(LOOKS[0]);
  });
});

describe('the ink', () => {
  it('only patches carry ink, most where a crest crosses one', () => {
    expect(coverOf(0.1, 1)).toBe(0);
    expect(coverOf(0.95, 0)).toBe(1);
    expect(inkOf(0, 1, 1)).toBe(0);
    expect(inkOf(1, 1, 1)).toBeCloseTo(1);
    expect(inkOf(1, 0, 1)).toBeCloseTo(0.35);
    expect(inkOf(0.5, 1, 1)).toBeLessThan(0.5);
  });

  it('keeps the middle quiet for the greeting and reaches full ink out by the sides', () => {
    expect(calmAt(640, 400, 1280, 800)).toBeCloseTo(CALM_FLOOR);
    expect(CALM_FLOOR).toBeGreaterThan(0.3);
    expect(CALM_FLOOR).toBeLessThan(0.6);
    expect(calmAt(20, 20, 1280, 800)).toBeGreaterThan(0.99);
    // full strength by about a third of the way to the edges
    expect(calmAt(640 + 0.6 * 640, 400, 1280, 800)).toBeGreaterThan(0.9);
    // and it deepens steadily towards the middle
    expect(calmAt(640 + 0.2 * 640, 400, 1280, 800)).toBeLessThan(calmAt(640 + 0.4 * 640, 400, 1280, 800));
  });
});

describe('the dots', () => {
  it('lights k of every 64 dots for a level of k/64, wherever the tile falls', () => {
    expect(litIn(0)).toBe(0);
    expect(litIn(1)).toBe(64);
    for (let k = 0; k <= 64; k++) {
      expect(litIn(k / 64)).toBe(k);
      expect(litIn(k / 64, 21, 3)).toBe(k);
    }
  });

  it('keeps a dot on as the level rises, so a brightening field never flickers', () => {
    for (let i = 0; i < 64; i++) {
      let was = false;
      for (let level = 0; level <= 1; level += 1 / 300) {
        const on = ditherOn(level, i % 8, i >> 3);
        if (was) expect(on).toBe(true);
        was = on;
      }
      expect(bayerThreshold(i % 8, i >> 3)).toBe(bayerThreshold((i % 8) + 16, (i >> 3) + 8));
    }
  });

  it('makes a half level a checkerboard', () => {
    for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) expect(ditherOn(0.5, col, row)).toBe((col + row) % 2 === 0);
  });

  it('never fills a spot solid, and the faintest ink lights nothing', () => {
    expect(dotShare(0)).toBe(0);
    expect(dotShare(DOT_FLOOR)).toBe(0);
    expect(dotShare(DOT_FLOOR + 0.05)).toBeGreaterThan(0);
    expect(dotShare(1)).toBe(DOT_PEAK);
    expect(dotShare(4)).toBe(DOT_PEAK);
    expect(dotShare(-2)).toBe(0);
    expect(DOT_PEAK).toBeLessThan(0.7);
  });
});

describe('ripples', () => {
  const r = { lean: 0, curl: 0 };

  it('spreads fast at first and slows as it rings out', () => {
    expect(crestRadius(0)).toBe(0);
    const early = crestRadius(300) - crestRadius(0);
    const late = crestRadius(RIPPLE_LIFE_MS) - crestRadius(RIPPLE_LIFE_MS - 300);
    expect(early).toBeGreaterThan(3 * late);
    expect(crestRadius(RIPPLE_LIFE_MS)).toBeCloseTo(RIPPLE_REACH_PX);
  });

  it('is a band on its crest, nothing well inside or outside it', () => {
    const age = 800;
    const at = (d: number) => {
      // straight on, at the angle where both wobbles cross zero
      const wobbleFree = rippleAt(r, age, d, 0, 0, 0);
      return wobbleFree;
    };
    const crest = crestRadius(age);
    expect(at(crest)).toBeGreaterThan(0.3);
    expect(at(crest)).toBeGreaterThan(at(crest + 40));
    expect(at(crest + 300)).toBe(0);
    expect(at(crest - 300)).toBe(0);
    expect(at(5)).toBe(0);
  });

  it('trails a fainter crest behind the first', () => {
    const age = 1000;
    const crest = crestRadius(age);
    let dip = Infinity;
    let echo = 0;
    for (let d = crest - 120; d < crest - 10; d += 1) {
      const v = rippleAt(r, age, d, 0, 0, 0);
      if (d > crest - 50) dip = Math.min(dip, v);
      else echo = Math.max(echo, v);
    }
    expect(echo).toBeGreaterThan(dip);
    expect(echo).toBeLessThan(rippleAt(r, age, crest, 0, 0, 0));
  });

  it('fades as it ages and is gone at the end of its life', () => {
    const on = (age: number) => rippleAt(r, age, crestRadius(age), 0, 0, 0);
    expect(on(1800)).toBeLessThan(on(600));
    expect(on(RIPPLE_LIFE_MS)).toBe(0);
    expect(rippleAt(r, -5, 0, 0, 0, 0)).toBe(0);
  });

  it('wobbles: its outline is not a circle', () => {
    const age = 1200;
    const crest = crestRadius(age);
    const twisted = { lean: 1.1, curl: 2.3 };
    const along = [0, 0.7, 1.4, 2.1, 2.8].map((a) => rippleAt(twisted, age, crest * Math.cos(a), crest * Math.sin(a), 0, 0));
    expect(Math.max(...along) - Math.min(...along)).toBeGreaterThan(0.1);
  });

  it('draws denser than the field, thickest across a patch', () => {
    expect(ringShare(RING_MIN / 2, 0.6, 1)).toBe(0);
    expect(ringShare(0.8, 0.3, 0)).toBeGreaterThan(dotShare(0.3));
    expect(ringShare(0.8, 0.3, 1)).toBeGreaterThan(ringShare(0.8, 0.3, 0));
    expect(ringShare(1, 1, 1)).toBe(1);
  });
});
