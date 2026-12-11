// The Library's selection: which files are picked (by item key), whether the page is in select mode, and the file a
// Shift-click's range starts from. Pure, so the page (LibraryView.tsx) and its tests share it.

export interface Selection {
  /** select mode: a click picks instead of opening */
  on: boolean;
  keys: ReadonlySet<string>;
  /** the file the last click picked or left, where a Shift-click's range starts */
  anchor: string | null;
}

export const NO_SELECTION: Selection = { on: false, keys: new Set(), anchor: null };

/**
 * A click on `key` while selecting (or with Mod or Shift): Shift picks the range from the anchor to it among `order`
 * (the files that can be picked, as shown) on top of what's picked, the anchor staying where the last plain click set
 * it; otherwise it flips the one file, which becomes the anchor. Either way the page is in select mode after.
 */
export function pick(s: Selection, key: string, order: readonly string[], shift: boolean): Selection {
  const keys = new Set(s.keys);
  if (shift && s.anchor !== null) {
    const a = order.indexOf(s.anchor);
    const b = order.indexOf(key);
    if (a >= 0 && b >= 0) {
      for (const k of order.slice(Math.min(a, b), Math.max(a, b) + 1)) keys.add(k);
      return { on: true, keys, anchor: s.anchor };
    }
  }
  if (keys.has(key)) keys.delete(key); else keys.add(key);
  return { on: true, keys, anchor: key };
}

/** everything that can be picked, or nothing when it all is already */
export function toggleAll(s: Selection, order: readonly string[]): Selection {
  const all = order.length > 0 && order.every((k) => s.keys.has(k));
  return { on: true, keys: all ? new Set() : new Set(order), anchor: null };
}

/** only the picked files still shown (after a delete or a new search) */
export function keepShown(s: Selection, order: readonly string[]): Selection {
  const shown = new Set(order);
  const keys = new Set([...s.keys].filter((k) => shown.has(k)));
  return keys.size === s.keys.size ? s : { ...s, keys, anchor: s.anchor && shown.has(s.anchor) ? s.anchor : null };
}

export interface Box { left: number; top: number; right: number; bottom: number }

/** the box a drag from `a` to `b` draws */
export const boxOf = (a: { x: number; y: number }, b: { x: number; y: number }): Box =>
  ({ left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) });

/** the files a marquee touches: those whose box meets it */
export function touched(box: Box, tiles: readonly { key: string; box: Box }[]): string[] {
  return tiles.filter((t) => t.box.left < box.right && t.box.right > box.left && t.box.top < box.bottom && t.box.bottom > box.top).map((t) => t.key);
}

/** how far past this a press moves before it is a marquee, and how near the edge the page scrolls by itself */
export const MARQUEE_START = 6;
export const MARQUEE_EDGE = 48;

/** the page's scroll per frame while the pointer is near its top or bottom edge (faster the nearer), else 0 */
export function edgeScroll(y: number, top: number, bottom: number): number {
  if (y < top + MARQUEE_EDGE) return -Math.ceil(((top + MARQUEE_EDGE - y) / MARQUEE_EDGE) * 18);
  if (y > bottom - MARQUEE_EDGE) return Math.ceil(((y - (bottom - MARQUEE_EDGE)) / MARQUEE_EDGE) * 18);
  return 0;
}
