/**
 * A ref callback that restarts an element's running CSS animations from the page's first frame, so every repeating
 * animation of the same length (the shimmer on working labels) moves in step, wherever and whenever it appeared.
 */
export function onSameBeat(el: Element | null): void {
  if (!el?.getAnimations) return;
  for (const animation of el.getAnimations()) {
    if (animation.playState !== 'running') continue;
    try {
      animation.startTime = 0;
    } catch {
      /* an animation that can't be re-timed keeps its own start */
    }
  }
}
