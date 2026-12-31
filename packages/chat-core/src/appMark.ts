/**
 * AppuBot's logo mark: the app icon's two white pill eyes (apps/desktop/scripts/make-icon.mjs `EYE`), in tile units
 * (1024 = the tile edge to edge). Both apps draw it over their own fill: a team's tile wears it on the team's colour
 * (`teamTint`), so every team reads as AppuBot's and still tells apart from the others and from the orange app icon
 * itself; the flat logo wears it on the icon's orange.
 */
export const APP_MARK = {
  /** the tile's edge, the viewBox's size */
  size: 1024,
  /** each eye a tall pill: its width and height, its middle's distance from the tile's middle, and its middle's height */
  eye: { w: 108, h: 248, dx: 118, cy: 503 },
  /** under 24 px, bolder and on whole pixels at 16 (the menu bar glyph's, electron/trayGlyph.ts), so they stay crisp */
  eyeSmall: { w: 128, h: 256, dx: 128, cy: 512 },
  eyeColor: '#FFFFFF',
  /** the tile drawn flat: the icon's orange (the middle of its top-to-bottom run, make-icon.mjs) and its corners */
  tileColor: '#F28327',
  tileRadius: 236,
} as const;

/** One eye of the mark: a rounded rectangle whose radius is half its width. */
export interface AppMarkEye {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

/** The mark's eyes, left then right, for a mark drawn `size` px wide. */
export function appMarkEyes(size: number): AppMarkEye[] {
  const e = size < 24 ? APP_MARK.eyeSmall : APP_MARK.eye;
  return [-1, 1].map((side) => ({ x: APP_MARK.size / 2 + side * e.dx - e.w / 2, y: e.cy - e.h / 2, w: e.w, h: e.h, r: e.w / 2 }));
}
