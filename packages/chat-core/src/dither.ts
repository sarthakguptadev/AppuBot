// AppuBot's dither, shared by the desktop and the phone: the 8×8 ordered (Bayer) matrix the dotted pictures use, and
// the integer hash that seeds the grain and noise in them.

/** The 8×8 Bayer matrix, row by row: every value 0..63 once, each next one as far from the ones before as it can be. */
export const BAYER8: Uint8Array = (() => {
  let m = [[0]];
  for (let size = 1; size < 8; size *= 2) {
    const next: number[][] = Array.from({ length: size * 2 }, () => new Array<number>(size * 2).fill(0));
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = 4 * m[y]![x]!;
        next[y]![x] = v;
        next[y]![x + size] = v + 2;
        next[y + size]![x] = v + 3;
        next[y + size]![x + size] = v + 1;
      }
    }
    m = next;
  }
  return Uint8Array.from(m.flat());
})();

/**
 * A number in [0, 1) for a cell of an integer grid (x, y, z), the same every time and unrelated to its neighbours'.
 * The three coordinates are folded in one at a time (multiply, rotate), then the bits are scattered with the 32-bit
 * MurmurHash3 finaliser, so a step of one in any coordinate flips about half the output bits.
 */
export function hashCell(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 0x9e3779b1);
  h = Math.imul(((h << 13) | (h >>> 19)) ^ (y | 0), 0x85ebca77);
  h = Math.imul(((h << 13) | (h >>> 19)) ^ (z | 0), 0xc2b2ae3d);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
