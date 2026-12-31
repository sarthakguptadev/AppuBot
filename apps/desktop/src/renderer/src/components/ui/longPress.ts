/**
 * A finger held on a row or a button opens its right-click menu. Safari on an iPhone sends no right-click for one, so
 * this sends it; a browser that sends its own (Chrome on Android) is left to it. Words keep the finger for selecting.
 */
const HOLD_MS = 450;
/** a finger that moves this far is scrolling */
const MOVED_PX = 10;
const HELD = 'button, [role="button"], a[href]';

export function watchLongPress(): () => void {
  if (typeof window === 'undefined' || !('ontouchstart' in window)) return () => undefined;
  let hold: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  let opened = false;
  const drop = () => { if (hold) clearTimeout(hold.timer); hold = null; };
  const start = (e: TouchEvent) => {
    drop();
    opened = false;
    const at = e.touches[0];
    const el = e.target instanceof Element ? e.target : null;
    if (!at || e.touches.length > 1 || !el?.closest(HELD)) return;
    const { clientX: x, clientY: y } = at;
    hold = {
      x, y,
      timer: setTimeout(() => {
        hold = null;
        // dispatchEvent is false once a surface under the finger took it and its menu opened
        opened = !el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 2 }));
      }, HOLD_MS),
    };
  };
  const move = (e: TouchEvent) => {
    const at = e.touches[0];
    if (hold && at && Math.hypot(at.clientX - hold.x, at.clientY - hold.y) > MOVED_PX) drop();
  };
  // the finger coming up from an opened menu isn't a press on the row
  const end = (e: TouchEvent) => { drop(); if (opened && e.cancelable) e.preventDefault(); opened = false; };
  const native = (e: Event) => { if (e.isTrusted) drop(); };
  window.addEventListener('touchstart', start, { passive: true });
  window.addEventListener('touchmove', move, { passive: true });
  window.addEventListener('touchend', end, { passive: false });
  window.addEventListener('touchcancel', drop);
  window.addEventListener('contextmenu', native, true);
  return () => {
    drop();
    window.removeEventListener('touchstart', start);
    window.removeEventListener('touchmove', move);
    window.removeEventListener('touchend', end);
    window.removeEventListener('touchcancel', drop);
    window.removeEventListener('contextmenu', native, true);
  };
}
