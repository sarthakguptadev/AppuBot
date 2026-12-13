/**
 * Calls `tick` every `everyMs` while the window is on screen, for labels that show the time (a live clock). Hidden,
 * it stops; shown again, it ticks at once, so the label catches up instead of replaying what it missed. Returns the
 * function that stops it for good.
 */
export function tickWhileVisible(tick: () => void, everyMs: number): () => void {
  let next: ReturnType<typeof setTimeout> | null = null;
  const halt = () => {
    if (next !== null) clearTimeout(next);
    next = null;
  };
  const loop = (delay: number) => {
    next = setTimeout(() => {
      tick();
      loop(everyMs);
    }, delay);
  };
  const onVisibility = () => {
    halt();
    if (document.visibilityState === 'visible') loop(0);
  };
  document.addEventListener('visibilitychange', onVisibility);
  if (document.visibilityState === 'visible') loop(everyMs);
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    halt();
  };
}
