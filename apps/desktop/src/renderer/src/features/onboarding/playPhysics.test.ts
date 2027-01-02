import { describe, expect, it } from 'vitest';
import { BODY, HELD, R, TX, TY, VX, VY, WAIT, X, Y, atRest, leadFrom, openFloor, settle, startBodies, stepBodies, type PlayBox } from './playPhysics';

const BOX: PlayBox = { w: 390, h: 720, top: 60 };
// the welcome's sixteen, as radii
const RADII = [66, 50, 48, 45, 43, 41, 39, 37, 35, 33, 31, 29, 27, 25, 23, 21];

/** Run `seconds` at 60 frames a second; answers the last step's fastest body. */
function run(s: number[], seconds: number, box = BOX): number {
  let fastest = Infinity;
  for (let f = 0; f < Math.round(seconds * 60); f++) fastest = stepBodies(s, 1 / 60, box);
  return fastest;
}

const bodies = (s: number[]) => Array.from({ length: s.length / BODY }, (_, i) => ({ x: s[i * BODY + X]!, y: s[i * BODY + Y]!, r: s[i * BODY + R]! }));

function deepestOverlap(s: number[]): number {
  const b = bodies(s);
  let worst = 0;
  for (let i = 0; i < b.length; i++) {
    for (let j = i + 1; j < b.length; j++) {
      worst = Math.max(worst, b[i]!.r + b[j]!.r - Math.hypot(b[i]!.x - b[j]!.x, b[i]!.y - b[j]!.y));
    }
  }
  return worst;
}

describe('the welcome’s bots', () => {
  it('start above the room, the biggest in the middle', () => {
    const s = startBodies(RADII, BOX);
    expect(s).toHaveLength(RADII.length * BODY);
    for (const b of bodies(s)) expect(b.y).toBeLessThan(0);
    expect(s[X]).toBeCloseTo(BOX.w / 2);
  });

  it('fall in, and come to rest in a heap inside the room without sinking into each other', () => {
    const s = startBodies(RADII, BOX);
    const fastest = run(s, 9);
    expect(atRest(fastest)).toBe(true);
    // a pile, not a column: it stays in the lower half of the room
    expect(Math.min(...bodies(s).map((b) => b.y - b.r))).toBeGreaterThan(BOX.h * 0.45);
    for (const b of bodies(s)) {
      expect(b.x).toBeGreaterThanOrEqual(b.r - 0.5);
      expect(b.x).toBeLessThanOrEqual(BOX.w - b.r + 0.5);
      expect(b.y).toBeLessThanOrEqual(BOX.h - b.r + 0.5);
      expect(b.y).toBeGreaterThan(BOX.top);
    }
    expect(deepestOverlap(s)).toBeLessThan(1.5);
    // too many to stand side by side: someone is up on the others
    expect(bodies(s).some((b) => b.y < BOX.h - b.r - 20)).toBe(true);
  });

  it('a held body goes to the finger and stays in the room; let go with a throw, it flies and comes back down', () => {
    const s = startBodies(RADII, BOX);
    run(s, 9);
    s[HELD] = 1;
    s[TX] = 9999;
    s[TY] = -500;
    run(s, 1);
    // up in the top right corner (a small one riding along may be wedged beside it)
    expect(s[X]).toBeGreaterThan(BOX.w - RADII[0]! - 45);
    expect(s[X]).toBeLessThanOrEqual(BOX.w - RADII[0]! + 0.5);
    expect(s[Y]).toBeLessThan(BOX.top + RADII[0]! + 45);
    s[HELD] = 0;
    s[VX] = -1800;
    s[VY] = 600;
    run(s, 0.2);
    expect(s[X]).toBeLessThan(BOX.w - RADII[0]! - 100);
    const fastest = run(s, 9);
    expect(atRest(fastest)).toBe(true);
    expect(deepestOverlap(s)).toBeLessThan(1.5);
  });

  it('a held body shoves the others aside; pushed into a packed heap it is held off rather than sinking in', () => {
    const s = startBodies(RADII, BOX);
    run(s, 9);
    const other = 1 * BODY;
    s[HELD] = 1;
    s[TX] = s[other + X]!;
    s[TY] = s[other + Y]!;
    run(s, 1.5);
    expect(deepestOverlap(s)).toBeLessThan(6);
    // let go, the heap settles again
    s[HELD] = 0;
    expect(atRest(run(s, 9))).toBe(true);
    expect(deepestOverlap(s)).toBeLessThan(1.5);
  });

  it('a long frame is stepped in pieces, never jumped through the floor', () => {
    const s = startBodies([40], BOX);
    for (let f = 0; f < 200; f++) stepBodies(s, 0.25, BOX);
    expect(s[Y]).toBeCloseTo(BOX.h - 40, 0);
  });
});

describe('the heap whose first body is on the page already', () => {
  it('takes him from where he stands, and the others come after him', () => {
    const s = startBodies(RADII, BOX);
    leadFrom(s, 195, 360, 39);
    expect(bodies(s)[0]).toEqual({ x: 195, y: 360, r: 39 });
    // a hop first, and nobody else in the room yet
    run(s, 0.1);
    expect(s[Y]!).toBeLessThan(360);
    run(s, 0.3);
    expect(bodies(s).slice(1).every((b) => b.y + b.r < 0)).toBe(true);
    expect(atRest(run(s, 9))).toBe(true);
    for (const b of bodies(s)) expect(b.y).toBeLessThanOrEqual(BOX.h - b.r + 0.5);
  });

  it('right under the top he doesn’t hop out of the room', () => {
    const s = startBodies(RADII, BOX);
    const box = { ...BOX, top: 0 };
    leadFrom(s, 195, 34, 19.5);
    for (let f = 0; f < 30; f++) {
      stepBodies(s, 1 / 60, box);
      expect(s[Y]! - s[R]!).toBeGreaterThanOrEqual(0);
    }
  });

  it('lies settled at once where nothing may move, also in a new room', () => {
    const s = startBodies(RADII, BOX);
    settle(s, BOX);
    expect(atRest(stepBodies(s, 1 / 60, BOX))).toBe(true);
    const small = { ...BOX, h: 560 };
    settle(s, small);
    expect(atRest(stepBodies(s, 1 / 60, small))).toBe(true);
    for (const b of bodies(s)) expect(b.y).toBeLessThanOrEqual(small.h - b.r + 0.5);
  });

  it('the floor open, they are all out of the room in under a second, and he was at once', () => {
    const s = startBodies(RADII, BOX);
    settle(s, BOX);
    s[BODY + HELD] = 1;
    const box = openFloor(s, BOX);
    expect(s[X]!).toBeLessThan(-s[R]!);
    run(s, 0.9, box);
    expect(s[X]!).toBeLessThan(-s[R]!);
    for (const b of bodies(s).slice(1)) expect(b.y - b.r).toBeGreaterThan(BOX.h);
  });

  it('the floor open while they still drop in, the ones above never come', () => {
    const s = startBodies(RADII, BOX);
    run(s, 0.55);
    const above = bodies(s).flatMap((_, i) => (s[i * BODY + WAIT]! > 0 ? [i] : []));
    expect(above.length).toBeGreaterThan(3);
    run(s, 3, openFloor(s, BOX));
    for (const i of above) expect(s[i * BODY + Y]!).toBeLessThan(0);
  });
});
