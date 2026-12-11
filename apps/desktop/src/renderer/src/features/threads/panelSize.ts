/** The Threads page's reading panel: how wide it starts, the least it and the list keep, and the width kept for this install. */
export const PANEL_DEFAULT = 420;
export const PANEL_MIN = 320;
/** the least the list keeps beside it */
export const LIST_MIN = 320;
const KEY = 'appubot.threads.panelWidth';

/** a width the page has room for: at least `PANEL_MIN`, leaving the list `LIST_MIN` */
export function clampPanel(w: number, page: number): number {
  const most = Math.max(PANEL_MIN, page - LIST_MIN);
  return Math.round(Math.min(most, Math.max(PANEL_MIN, w)));
}

export function loadPanelWidth(): number {
  try {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) && n >= PANEL_MIN ? n : PANEL_DEFAULT;
  } catch { return PANEL_DEFAULT; }
}

export function savePanelWidth(w: number): void {
  try { localStorage.setItem(KEY, String(Math.round(w))); } catch { /* not kept */ }
}
