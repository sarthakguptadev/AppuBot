/**
 * The sidebar folded to a strip of the bots' avatars beside the rail (⌘B / Ctrl+B; the strip's foot button opens it again). This window
 * remembers it across restarts.
 */
import { create } from 'zustand';

/** the folded strip's width: a 44px avatar button with 10px either side */
export const FOLDED_WIDTH = 64;

const KEY = 'appubot.sidebarFolded';

function load(): boolean {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export const useSidebarFold = create<{ folded: boolean }>()(() => ({ folded: load() }));

export function setSidebarFolded(folded: boolean): void {
  useSidebarFold.setState({ folded });
  try { localStorage.setItem(KEY, folded ? '1' : '0'); } catch { /* storage off: it just isn't kept */ }
}

export const toggleSidebar = (): void => setSidebarFolded(!useSidebarFold.getState().folded);
