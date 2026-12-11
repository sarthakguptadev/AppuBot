/**
 * The pages under the rail's tabs, each taking the chat's place. A page is in the rail when the person pinned it, and
 * out of it when they unpinned it; with neither, by its own rule (the Dashboard while it holds a card or is the page
 * open, the others always). Every page, in the rail or not, is in the rail's ⋯ with its pin. The pins are this
 * install's, kept across restarts and shared by its windows.
 */
import { create } from 'zustand';
import type { MessageKey } from '@appubot/chat-core';
import { CalendarClock, ChartArea, LayoutDashboard, Library, ListChecks, Waypoints, type LucideIcon } from '../ui/icons';
import type { MainPage } from '../../lib/store';

export type RailPage = Exclude<MainPage, 'search'>;

export interface RailPageItem {
  page: RailPage;
  icon: LucideIcon;
  /** its name, in the tooltip and the ⋯ */
  label: MessageKey;
}

export const RAIL_PAGES: readonly RailPageItem[] = [
  { page: 'dashboard', icon: LayoutDashboard, label: 'dashboard.title' },
  { page: 'library', icon: Library, label: 'library.title' },
  { page: 'planning', icon: CalendarClock, label: 'planning.title' },
  { page: 'workflows', icon: Waypoints, label: 'workflows.title' },
  { page: 'threads', icon: ListChecks, label: 'threads.title' },
  { page: 'usage', icon: ChartArea, label: 'settings.page.usage' },
];

export const isRailPage = (p: MainPage | null): p is RailPage => RAIL_PAGES.some((x) => x.page === p);

/** the person's own choice per page: pinned, unpinned, or (missing) the page's rule */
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

/** what a page's own rule says when the person chose nothing: the Dashboard needs a card or to be open, Planning to be open (the ⋯ opens it), the others are always in */
export interface RailRule { dashboardCards: number; open: MainPage | null }

/** whether the page's pin shows as on: the person's choice, else its rule */
export function railPinned(page: RailPage, pins: RailPins, rule: RailRule): boolean {
  return pins[page] ?? (page === 'dashboard' ? rule.dashboardCards > 0 || rule.open === page : page === 'planning' ? rule.open === page : true);
}

/** the pages in the rail, in RAIL_PAGES order */
export const railShown = (pins: RailPins, rule: RailRule): RailPageItem[] => RAIL_PAGES.filter((x) => railPinned(x.page, pins, rule));
