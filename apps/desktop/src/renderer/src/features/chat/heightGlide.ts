/**
 * The composer's height follows its draft in a glide (the pill's own `transition`: 300ms, 120ms with Reduce motion):
 * `glideHeight` runs right after the draft changed, before it paints, pins the height it had and lets it move to the
 * one it has now. Deleting text holds the old height for that frame instead of jumping down.
 */
export function glideHeight(el: HTMLElement, last: number | null): number {
  // a glide under way starts the next one from where it is on screen
  const from = el.style.height ? el.getBoundingClientRect().height : last;
  el.style.transition = 'none';
  el.style.height = '';
  el.style.overflow = '';
  const to = el.getBoundingClientRect().height;
  if (from === null || Math.abs(to - from) < 1) { el.style.transition = ''; return to; }
  el.style.height = `${from}px`;
  el.style.overflow = 'hidden';
  void el.offsetHeight;
  el.style.transition = '';
  el.style.height = `${to}px`;
  const settle = (e: TransitionEvent) => {
    if (e.target !== el || e.propertyName !== 'height') return;
    el.removeEventListener('transitionend', settle);
    if (el.style.height === `${to}px`) { el.style.height = ''; el.style.overflow = ''; }
  };
  el.addEventListener('transitionend', settle);
  return to;
}
