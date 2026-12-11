// The picture viewer's zoom and pan (GalleryDialog.tsx): a scale from fitted (1) to ZOOM_MAX, and an offset from the
// stage's centre, kept so the picture never pulls away from the stage's edges once it is bigger than the stage.

export const ZOOM_MAX = 6;
/** a double-click's zoom */
export const ZOOM_TAP = 2.5;
/** what an arrow key pans by, in screen pixels */
export const PAN_STEP = 80;
/** how far a drag on a fitted picture goes before it counts as a swipe to the next or previous one */
export const SWIPE_PX = 48;

export interface View { scale: number; x: number; y: number }
export interface Size { width: number; height: number }
export interface Point { x: number; y: number }

export const FIT: View = { scale: 1, x: 0, y: 0 };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** `v` with its scale in range and its offset no further than the picture's edges allow (centred where it fits) */
export function clampView(v: View, picture: Size, stage: Size): View {
  const scale = clamp(v.scale, 1, ZOOM_MAX);
  const mx = Math.max(0, (picture.width * scale - stage.width) / 2);
  const my = Math.max(0, (picture.height * scale - stage.height) / 2);
  // + 0: no -0 where the picture is centred
  return { scale, x: clamp(v.x, -mx, mx) + 0, y: clamp(v.y, -my, my) + 0 };
}

/** `v` zoomed to `scale`, the point `at` (from the stage's centre) staying where it is on screen */
export function zoomAt(v: View, scale: number, at: Point = { x: 0, y: 0 }): View {
  const s = clamp(scale, 1, ZOOM_MAX);
  const k = s / v.scale;
  return { scale: s, x: at.x - (at.x - v.x) * k, y: at.y - (at.y - v.y) * k };
}

/** a wheel turn's zoom: smooth for a trackpad's pinch (small deltas), a step for a mouse wheel's notch */
export const wheelScale = (scale: number, deltaY: number): number => clamp(scale * Math.exp(-clamp(deltaY, -100, 100) * 0.01), 1, ZOOM_MAX);

/** what a drag that ended `dx`, `dy` from where it started does on a fitted picture: step back (-1), on (1) or nothing */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(dy)) return 0;
  return dx < 0 ? 1 : -1;
}
