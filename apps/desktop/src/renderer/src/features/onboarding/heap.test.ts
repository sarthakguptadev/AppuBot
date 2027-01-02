import { describe, expect, it } from 'vitest';
import { BOT_BODY } from '@appubot/chat-core';
import { Heap, circlesOf, outlineOf, type HeapBot } from './heap';

const W = 1040;
const H = 760;
const SHAPES = ['squircle', 'hex', 'drop', 'cloud', 'square', 'circle'] as const;
const bots: HeapBot[] = [{ shape: 'round', size: 170 }, ...Array.from({ length: 23 }, (_, i) => ({ shape: SHAPES[i % 6]!, size: 130 - i * 3 }))];
/** the same numbers every run */
const dice = () => { let n = 7; return () => (n = (n * 16807) % 2147483647) / 2147483647; };
const made = () => new Heap(W, H, bots, { x: W / 2, y: H / 2, r: 39 }, dice());

describe('a shape as circles', () => {
  it('stays in its outline and reaches nearly all of it', () => {
    for (const s of SHAPES) {
      const line = outlineOf(BOT_BODY[s]);
      const ys = line.map((p) => p[1]);
      const my = (Math.min(...ys) + Math.max(...ys)) / 2;
      const circles = circlesOf(BOT_BODY[s]);
      expect(circles.length).toBeLessThanOrEqual(12);
      const gaps = line.map(([x, y]) => Math.min(...circles.map((c) => Math.hypot(x - 50 - c.x, y - my - c.y) - c.r)));
      expect(Math.min(...gaps)).toBeGreaterThan(-0.5);
      expect(gaps.filter((g) => g < 3).length / gaps.length).toBeGreaterThan(0.9);
    }
  });
});

describe('the heap', () => {
  it('falls in, says so, and comes to rest in the window, heads up', () => {
    const h = made();
    let landed = 0;
    let rest = 0;
    for (let i = 1; i <= 120 * 14 && !rest; i++) {
      const moving = h.step(1 / 120);
      if (!landed && h.landed()) landed = i / 120;
      if (!moving) rest = i / 120;
    }
    expect(landed).toBeGreaterThan(1);
    expect(landed).toBeLessThan(3);
    expect(rest).toBeGreaterThan(0);
    bots.forEach((_, i) => {
      const p = h.at(i)!;
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(W);
      expect(p.y).toBeLessThan(H);
      expect(Math.abs(p.deg)).toBeLessThan(75);
    });
  });

  it('takes the first one from where it stands: also right under the top it stays in the window', () => {
    const h = new Heap(W, H, bots, { x: 300, y: 34, r: 19.5 }, dice());
    h.step(1 / 120);
    expect(h.at(0)!.x).toBeCloseTo(300, 0);
    for (let i = 0; i < 60; i++) { expect(h.at(0)!.y).toBeGreaterThan(19); h.step(1 / 120); }
    expect(h.at(0)!.y).toBeGreaterThan(34);
  });

  it('is picked up where the pointer is, follows it, and is thrown', () => {
    const h = made();
    h.settle();
    const from = h.at(0)!;
    expect(h.under(from.x, from.y)).toBe(0);
    expect(h.under(W / 2, 20)).toBe(-1);
    h.grab(0, from.x, from.y);
    h.pull(300, 200);
    for (let i = 0; i < 120; i++) h.step(1 / 120);
    expect(Math.hypot(h.at(0)!.x - 300, h.at(0)!.y - 200)).toBeLessThan(30);
    for (let i = 0; i < 12; i++) { h.pull(300 + i * 30, 200); h.step(1 / 120); }
    h.drop();
    const let0 = h.at(0)!.x;
    for (let i = 0; i < 24; i++) h.step(1 / 120);
    expect(h.at(0)!.x - let0).toBeGreaterThan(40);
    // pulled far out of the window, it stays in it
    h.grab(0, h.at(0)!.x, h.at(0)!.y);
    for (let i = 0; i < 240; i++) { h.pull(5000, -5000); h.step(1 / 120); }
    expect(h.at(0)!.x).toBeLessThan(W);
    expect(h.at(0)!.y).toBeGreaterThan(0);
  });

  it('stands on the new floor when the window changes, and falls out when the floor opens', () => {
    const h = made();
    h.settle();
    h.resize(960, 640, bots.map((b) => b.size));
    h.settle();
    bots.forEach((_, i) => { expect(h.at(i)!.y).toBeLessThan(640); expect(h.at(i)!.x).toBeLessThan(960); });
    h.open(0);
    for (let i = 0; i < 120; i++) h.step(1 / 120);
    expect(h.at(0)).toBeNull();
    for (let i = 1; i < bots.length; i++) expect(h.at(i)!.y).toBeGreaterThan(640);
  });
});
