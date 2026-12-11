// The board's camera kept on the step the workflow chat's builder works on, moving only once that step leaves the middle
// three quarters of the view.

/** following eases toward its goal with this time constant */
export const FOLLOW_MS = 180;
/** the share of the view, around its middle, a followed step may move in before the camera follows */
export const FOLLOW_ZONE = 0.75;

/**
 * How far the camera moves this frame to keep a point (on screen) in view: nothing while it sits in the middle
 * `FOLLOW_ZONE` of the view, else a share of the way to centring it, by the time passed (all of it under reduced motion).
 * `centring` carries on until it is centred.
 */
export function followStep(view: { w: number; h: number }, at: { x: number; y: number }, elapsed: number, centring: boolean, still = false): { dx: number; dy: number; centring: boolean } {
  const dx = view.w / 2 - at.x;
  const dy = view.h / 2 - at.y;
  const go = centring || Math.abs(dx) > (view.w * FOLLOW_ZONE) / 2 || Math.abs(dy) > (view.h * FOLLOW_ZONE) / 2;
  if (!go || Math.hypot(dx, dy) < 0.5) return { dx: 0, dy: 0, centring: false };
  const share = still ? 1 : 1 - Math.exp(-Math.max(0, elapsed) / FOLLOW_MS);
  return { dx: dx * share, dy: dy * share, centring: true };
}
