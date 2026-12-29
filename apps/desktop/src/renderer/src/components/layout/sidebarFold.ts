/**
 * The sidebar folded to a strip of the bots' avatars beside the rail (⌘B / Ctrl+B; the strip's foot button opens it again). This window
 * remembers it across restarts.
 */
import { create } from 'zustand';
import { RAIL_WIDTH, getState } from '../../lib/store';
import { TAB_ROW } from '../../lib/tabRow';

/** a page keeps at least this much beside the open list: with less room the list folds by itself, and is as it was once there is room again */
const PAGE_MIN = 600;

/** the folded strip's width: a 44px avatar button with 10px either side */
export const FOLDED_WIDTH = 64;

const KEY = 'appubot.sidebarFolded';

function load(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export const useSidebarFold = create<{ folded: boolean }>()(() => ({ folded: load() }));

/** the window has no room for the open list beside a page (watchListRoom): what is folded or opened there is for now, not kept */
let tight = false;

export function setSidebarFolded(folded: boolean): void {
  useSidebarFold.setState({ folded });
  if (tight) return;
  try { localStorage.setItem(KEY, folded ? '1' : '0'); } catch { /* storage off: it just isn't kept */ }
}

export const toggleSidebar = (): void => setSidebarFolded(!useSidebarFold.getState().folded);

/** Under the row of tabs, where the list stands beside every page: folds it while the window is too small for both. */
export function watchListRoom(): () => void {
  if (!TAB_ROW) return () => undefined;
  const fit = () => {
    const now = window.innerWidth - RAIL_WIDTH - getState().sidebarWidth < PAGE_MIN;
    if (now === tight) return;
    tight = now;
    useSidebarFold.setState({ folded: tight || load() });
  };
  fit();
  window.addEventListener('resize', fit);
  return () => window.removeEventListener('resize', fit);
}
