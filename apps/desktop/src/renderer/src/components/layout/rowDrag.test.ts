import { describe, expect, it } from 'vitest';
import { dropSlot, keySlot, landingTop, movesRow, slideOf } from './rowDrag';

const key = (k: string, mods: Partial<{ altKey: boolean; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }> = { altKey: true }) =>
  ({ key: k, altKey: false, metaKey: false, ctrlKey: false, shiftKey: false, ...mods });

describe('dragging a sidebar row', () => {
  // four rows 58px apart: their middles
  const mids = [29, 88, 147, 206];

  it('lands before the first row whose middle is below the dragged row\'s', () => {
    expect(dropSlot(mids, 0)).toBe(0);
    expect(dropSlot(mids, 30)).toBe(1);
    expect(dropSlot(mids, 150)).toBe(3);
    expect(dropSlot(mids, 500)).toBe(4);
  });

  it('moves nothing on the row\'s own two edges', () => {
    expect(movesRow(1, 1)).toBe(false);
    expect(movesRow(1, 2)).toBe(false);
    expect(movesRow(1, 0)).toBe(true);
    expect(movesRow(1, 3)).toBe(true);
  });

  it('slides the rows a held row passes aside, opening the gap it lands in', () => {
    // the last of four rows held over slot 1 (between the first and second): the second and third slide down
    expect([0, 1, 2, 3].map((i) => slideOf(i, 3, 1, 59))).toEqual([0, 59, 59, 0]);
    // the first held over slot 3 (before the last): the second and third slide up
    expect([0, 1, 2, 3].map((i) => slideOf(i, 0, 3, 59))).toEqual([0, -59, -59, 0]);
    // over its own place: nothing moves
    expect([0, 1, 2, 3].map((i) => slideOf(i, 1, 2, 59))).toEqual([0, 0, 0, 0]);
  });

  it('shows where the held row lands: in the gap the slid rows leave', () => {
    // rows 58px tall, 1px apart; the third (a 70px row, its threads open) is taller
    const rows = [{ top: 0, height: 58 }, { top: 59, height: 58 }, { top: 118, height: 70 }, { top: 189, height: 58 }];
    expect(landingTop(rows, 3, 0)).toBe(0);
    expect(landingTop(rows, 3, 2)).toBe(118);
    expect(landingTop(rows, 0, 3)).toBe(188 - 58);
    expect(landingTop(rows, 0, 4)).toBe(247 - 58);
    expect(landingTop(rows, 1, 2)).toBe(59);
  });

  it('moves the focused row one place with ⌥↑ and ⌥↓, and not past an end', () => {
    expect(keySlot(key('ArrowUp'), 2, 4)).toBe(1);
    expect(keySlot(key('ArrowDown'), 2, 4)).toBe(4);
    expect(keySlot(key('ArrowUp'), 0, 4)).toBeNull();
    expect(keySlot(key('ArrowDown'), 3, 4)).toBeNull();
  });

  it('leaves plain arrows and other shortcuts alone', () => {
    expect(keySlot(key('ArrowUp', {}), 2, 4)).toBeNull();
    expect(keySlot(key('ArrowUp', { altKey: true, shiftKey: true }), 2, 4)).toBeNull();
    expect(keySlot(key('ArrowUp', { altKey: true, metaKey: true }), 2, 4)).toBeNull();
    expect(keySlot(key('Enter'), 2, 4)).toBeNull();
  });
});
