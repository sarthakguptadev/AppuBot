import { describe, expect, it } from 'vitest';
import { columnsFor, masonry } from './layout';

describe("the Library's mosaic", () => {
  it('puts each tile into the shortest column, the first of equals', () => {
    const { places, height } = masonry([100, 50, 80, 30, 40], 3, 8);
    expect(places).toEqual([
      { column: 0, top: 0 },
      { column: 1, top: 0 },
      { column: 2, top: 0 },
      { column: 1, top: 58 },
      { column: 2, top: 88 },
    ]);
    expect(height).toBe(128);
  });

  it('keeps one column at the least, and is empty with no tiles', () => {
    expect(masonry([10, 20], 0, 8)).toEqual({ places: [{ column: 0, top: 0 }, { column: 0, top: 18 }], height: 38 });
    expect(masonry([], 4, 8)).toEqual({ places: [], height: 0 });
  });

  it('fits as many columns of the least width as the page holds, up to the most', () => {
    expect(columnsFor(912, 220, 8, 4)).toBe(4);
    expect(columnsFor(700, 220, 8, 4)).toBe(3);
    expect(columnsFor(200, 220, 8, 4)).toBe(1);
    expect(columnsFor(2000, 220, 8, 4)).toBe(4);
  });
});
