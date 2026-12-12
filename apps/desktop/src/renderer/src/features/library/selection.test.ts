import { describe, expect, it } from 'vitest';
import { NO_SELECTION, boxOf, edgeScroll, keepShown, pick, toggleAll, touched } from './selection';

const order = ['a', 'b', 'c', 'd', 'e'];
const keys = (s: { keys: ReadonlySet<string> }) => [...s.keys].sort();

describe('the Library selection', () => {
  it('flips one file and enters select mode', () => {
    const s = pick(NO_SELECTION, 'b', order, false);
    expect(s.on).toBe(true);
    expect(keys(s)).toEqual(['b']);
    expect(keys(pick(s, 'b', order, false))).toEqual([]);
  });

  it('adds the range from the last one picked on Shift, either way round', () => {
    const s = pick(pick(NO_SELECTION, 'b', order, false), 'd', order, true);
    expect(keys(s)).toEqual(['b', 'c', 'd']);
    expect(keys(pick(pick(NO_SELECTION, 'e', order, false), 'c', order, true))).toEqual(['c', 'd', 'e']);
    // with nothing to start from, Shift picks the one file
    expect(keys(pick(NO_SELECTION, 'c', order, true))).toEqual(['c']);
  });

  it('keeps a Shift range running from the last plain click, however many Shift-clicks follow', () => {
    const a = pick(pick(NO_SELECTION, 'b', order, false), 'd', order, true);
    expect(a.anchor).toBe('b');
    expect(keys(pick(a, 'a', order, true))).toEqual(['a', 'b', 'c', 'd']);
    expect(pick(a, 'a', order, true).anchor).toBe('b');
    expect(pick(a, 'e', order, false).anchor).toBe('e');
  });

  it('picks everything, then nothing', () => {
    const all = toggleAll(NO_SELECTION, order);
    expect(keys(all)).toEqual(order);
    expect(keys(toggleAll(all, order))).toEqual([]);
  });

  it('keeps only the picked files still shown', () => {
    const s = toggleAll(NO_SELECTION, order);
    expect(keys(keepShown(s, ['a', 'e']))).toEqual(['a', 'e']);
    expect(keepShown(s, order)).toBe(s);
  });

  it('picks the files a marquee touches', () => {
    const tile = (key: string, left: number, top: number) => ({ key, box: { left, top, right: left + 100, bottom: top + 80 } });
    const tiles = [tile('a', 0, 0), tile('b', 110, 0), tile('c', 0, 90), tile('d', 110, 90)];
    expect(touched(boxOf({ x: 150, y: 40 }, { x: 50, y: 20 }), tiles)).toEqual(['a', 'b']);
    expect(touched(boxOf({ x: 105, y: 85 }, { x: 108, y: 88 }), tiles)).toEqual([]);
  });

  it('scrolls near the edges only, faster nearer them', () => {
    expect(edgeScroll(300, 0, 600)).toBe(0);
    expect(edgeScroll(10, 0, 600)).toBeLessThan(0);
    expect(edgeScroll(595, 0, 600)).toBeGreaterThan(edgeScroll(560, 0, 600));
  });
});
