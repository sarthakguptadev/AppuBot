import { describe, expect, it } from 'vitest';
import { GAP_PX, ROW_PX, axisTicks, beforeOf, columnWidth, keyedIndex, keyedSize, reorder, sizePx, smallestSize, snapSize } from './dashboardLayout';

describe('the Dashboard grid on screen', () => {
  const colW = columnWidth(4 * 200 + 3 * GAP_PX);
  const pie = { kind: 'chart' as const, data: { type: 'pie' as const, labels: ['a'], series: [{ name: 'n', values: [1] }] } };
  const number = { kind: 'number' as const, data: { value: 1 } };

  it('draws a size over its cells, gaps included', () => {
    expect(colW).toBe(200);
    expect(sizePx({ w: 2, h: 3 }, colW)).toEqual({ width: 2 * 200 + GAP_PX, height: 3 * ROW_PX + 2 * GAP_PX });
    expect(sizePx({ w: 1, h: 1 }, colW)).toEqual({ width: 200, height: 136 });
  });

  it('moves a card along the order, the ones between shifting by one', () => {
    expect(reorder(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(reorder(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(reorder(['a', 'b'], 0, 5)).toEqual(['a', 'b']);
    expect(beforeOf(['b', 'a', 'c'], 'a')).toBe('c');
    expect(beforeOf(['b', 'c', 'a'], 'a')).toBeNull();
  });

  it('steps a card through the order with the arrows on its grip, never past an end', () => {
    expect(keyedIndex(1, 3, 'ArrowUp')).toBe(0);
    expect(keyedIndex(1, 3, 'ArrowRight')).toBe(2);
    expect(keyedIndex(1, 3, 'ArrowRight', true)).toBe(0);
    expect(keyedIndex(0, 3, 'ArrowLeft')).toBeNull();
    expect(keyedIndex(2, 3, 'ArrowDown')).toBeNull();
    expect(keyedIndex(1, 3, 'Enter')).toBeNull();
  });

  it('sizes a card a cell at a time with the arrows on its corner, only to sizes that fit it', () => {
    expect(keyedSize({ ...number, w: 1, h: 1 }, 'ArrowRight')).toEqual({ w: 2, h: 1 });
    expect(keyedSize({ ...number, w: 2, h: 1 }, 'ArrowRight', true)).toEqual({ w: 1, h: 1 });
    expect(keyedSize({ ...number, w: 1, h: 1 }, 'ArrowUp')).toBeNull();
    expect(keyedSize({ ...number, w: 4, h: 4 }, 'ArrowDown')).toBeNull();
    // a pie can't go under 2 × 2
    expect(keyedSize({ ...pie, w: 2, h: 2 }, 'ArrowLeft')).toBeNull();
    expect(keyedSize({ ...pie, w: 2, h: 2 }, 'ArrowDown')).toEqual({ w: 2, h: 3 });
    expect(smallestSize(pie)).toEqual({ w: 2, h: 2 });
    expect(smallestSize(number)).toEqual({ w: 1, h: 1 });
  });

  it('snaps a resize to the nearest cells, then to what fits the card', () => {
    expect(snapSize(number, 330, 200, colW)).toEqual({ w: 2, h: 1 });
    expect(snapSize(number, 5000, 5000, colW)).toEqual({ w: 4, h: 4 });
    expect(snapSize(pie, 120, 100, colW)).toEqual({ w: 2, h: 2 });
  });

  it('picks round axis steps that reach the top value', () => {
    expect(axisTicks(0, 87)).toEqual([0, 25, 50, 75, 100]);
    expect(axisTicks(0, 0)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    expect(axisTicks(-5, 10)[0]).toBeLessThanOrEqual(-5);
  });
});
