/**
 * The pages under the rail's tabs, each taking the chat's place. They are all pinned, so in the rail, until the
 * person unpins one. Every page, in the rail or not, is in the rail's ⋯ with its pin. The pins are this install's, kept
 * across restarts and shared by its windows.
 */
import { create } from 'zustand';
import type { MessageKey } from '@appubot/chat-core';
import { AlarmClock, LayoutDashboard, Library, Store, Waypoints, type LucideIcon } from '../ui/icons';
import type { MainPage } from '../../lib/store';
import { TAB_ROW } from '../../lib/tabRow';

export type RailPage = Exclude<MainPage, 'search' | 'start'>;

export interface RailPageItem {
  page: RailPage;
  icon: LucideIcon;
  /** its name, in the tooltip and the ⋯ */
  label: MessageKey;
}

export const RAIL_PAGES: readonly RailPageItem[] = [
  { page: 'dashboard', icon: LayoutDashboard, label: 'dashboard.title' },
  { page: 'library', icon: Library, label: 'library.title' },
  { page: 'planning', icon: AlarmClock, label: 'planning.title' },
  { page: 'workflows', icon: Waypoints, label: 'workflows.title' },
  { page: 'marketplace', icon: Store, label: 'marketplace.title' },
];

export const isRailPage = (p: MainPage | null): p is RailPage => RAIL_PAGES.some((x) => x.page === p);
/** the page takes the bots' list's place: a rail page fills the window from the rail to its edge, except under the row of tabs, where the list stays beside every page */
export const takesList = (p: MainPage | null): boolean => !TAB_ROW && isRailPage(p);

/** the person's own choice per page: pinned or not; a page with none is pinned */
export type RailPins = Partial<Record<RailPage, boolean>>;

const KEY = 'appubot.railPins';

function load(): RailPins {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (!raw || typeof raw !== 'object') return {};
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => isRailPage(k as MainPage) && typeof v === 'boolean')) as RailPins;
  } catch { return {}; }
}

export const useRailPins = create<{ pins: RailPins }>()(() => ({ pins: load() }));

export function setRailPin(page: RailPage, on: boolean): void {
  const pins = { ...useRailPins.getState().pins, [page]: on };
  useRailPins.setState({ pins });
  try { localStorage.setItem(KEY, JSON.stringify(pins)); } catch { /* storage off: it just isn't kept */ }
}

// another window of this install changed a pin
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => { if (e.key === KEY) useRailPins.setState({ pins: load() }); });

/** whether the page's pin shows as on: the person's choice, else yes */
export const railPinned = (page: RailPage, pins: RailPins): boolean => pins[page] ?? true;

/** the pages in the rail, in RAIL_PAGES order */
export const railShown = (pins: RailPins): RailPageItem[] => RAIL_PAGES.filter((x) => railPinned(x.page, pins));
