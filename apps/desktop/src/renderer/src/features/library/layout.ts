// The Library's mosaic: tiles of any height in as many columns as fit, each into the shortest. Pure.

/**
 * Tiles of any height in columns, each in turn into the shortest so far (the first of equals): where each one
 * goes (its column and top) and how tall the whole is. `gap` between tiles, down and across.
 */
export function masonry(heights: readonly number[], columns: number, gap: number): { places: { column: number; top: number }[]; height: number } {
  const tops = Array.from({ length: Math.max(1, columns) }, () => 0);
  const places = heights.map((h) => {
    let column = 0;
    for (let c = 1; c < tops.length; c++) if (tops[c]! < tops[column]!) column = c;
    const top = tops[column]!;
    tops[column] = top + h + gap;
    return { column, top };
  });
  return { places, height: Math.max(0, Math.max(...tops) - gap) };
}

/** how many columns of at least `min` wide fit in `width` with `gap` between, from 1 to `max` */
export const columnsFor = (width: number, min: number, gap: number, max: number): number =>
  Math.max(1, Math.min(max, Math.floor((width + gap) / (min + gap))));
