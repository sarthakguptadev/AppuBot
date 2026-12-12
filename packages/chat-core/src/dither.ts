// AppuBot's dither, shared by the desktop and the phone: the 8×8 ordered (Bayer) matrix the dotted pictures use, and
// the small hash their stars and noise are seeded from.
//
// `hash3` is ported from Synara's AsciiWaveBackground (apps/web/src/components/chat/AsciiWaveBackground.tsx,
// https://github.com/emanuele-web04/synara, MIT, (c) 2026 T3 Tools Inc. and Emanuele Di Pietro), unchanged.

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

/** A well-spread hash of three integers, in [0, 1). */
export function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
