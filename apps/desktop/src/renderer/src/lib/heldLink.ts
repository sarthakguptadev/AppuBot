/**
 * A link that came while the app couldn't follow it yet (first-run setup on screen): the last one is held and followed
 * as soon as setup is done, so an Add at appu.bot clicked mid-setup still opens its item afterwards.
 */
let held: (() => void) | null = null;

/** Follows the link now when the app is ready, else holds it (in place of one held before). */
export function followWhenReady(ready: () => boolean, go: () => void): void {
  if (ready()) go();
  else held = go;
}

/** Setup is done: the held link, if any, is followed (once). */
export function followHeld(): void {
  const go = held;
  held = null;
  go?.();
}
