// When a tooltip opens: a short wait on the first control, then at once while the pointer moves along to the next
// one (a tooltip showing, or one closed moments ago). Shared by every tooltip in the window.

/** the wait before the first tooltip */
export const OPEN_DELAY = 150;
/** how long after one closes the next still opens at once */
export const WARM_MS = 300;

/** The wait before a tooltip opens, given when the last one closed and whether one is showing now. */
export function openDelay(now: number, closedAt: number | null, showing: boolean): number {
  return showing || (closedAt !== null && now - closedAt <= WARM_MS) ? 0 : OPEN_DELAY;
}

let showing = 0;
let closedAt: number | null = null;

export const tipTiming = {
  delay: (): number => openDelay(Date.now(), closedAt, showing > 0),
  /** a tooltip opened; call the returned function when it closes */
  opened: (): (() => void) => {
    showing += 1;
    return () => { showing = Math.max(0, showing - 1); closedAt = Date.now(); };
  },
};
