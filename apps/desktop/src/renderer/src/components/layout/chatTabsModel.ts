// The chats open as tabs, as plain data (tested on its own): which bots and rooms are open, in what order, the one on
// screen, closing (its neighbour shows), stepping, moving, the tabs of bots and rooms that went away, and how they're
// kept on this device for each computer.
import type { AppState } from '../../lib/store';

/** a tab: `b:<bot id>` or `g:<group id>` */
export type TabId = string;
export const botTab = (id: string): TabId => `b:${id}`;
export const groupTab = (id: string): TabId => `g:${id}`;
export function tabTarget(id: TabId): { botId: string } | { groupId: string } | null {
  if (id.startsWith('b:')) return { botId: id.slice(2) };
  if (id.startsWith('g:')) return { groupId: id.slice(2) };
  return null;
}

type Lists = { bots: readonly { id: string }[]; groups: readonly { id: string }[] };
type Screen = Pick<AppState, 'selectedBotId' | 'selectedGroupId' | 'mainPage'>;

/** the chat on screen's tab: a room, else a bot's chat; none while a page is in the chat's place or no chat is open */
export function screenTab(s: Screen): TabId | null {
  if (s.mainPage) return null;
  return s.selectedGroupId ? groupTab(s.selectedGroupId) : s.selectedBotId ? botTab(s.selectedBotId) : null;
}

export const tabExists = (s: Lists, id: TabId): boolean => {
  const to = tabTarget(id);
  return !!to && ('botId' in to ? s.bots.some((b) => b.id === to.botId) : s.groups.some((g) => g.id === to.groupId));
};
/** a bot or chat shown before the computer has made it (lib/actions.ts): on screen, never kept */
export const localCopy = (id: TabId): boolean => id.slice(2).startsWith('local:');

/** a chat opened: its tab joins the end of the row unless it's open already */
export const openTab = (ids: readonly TabId[], id: TabId): TabId[] => (ids.includes(id) ? [...ids] : [...ids, id]);

/** the tabs drawn: the open ones whose bot or room still exists, and always the one on screen */
export function shownTabs(ids: readonly TabId[], s: Lists, on: TabId | null): TabId[] {
  const kept = ids.filter((id) => id === on || tabExists(s, id));
  return on && !kept.includes(on) ? [...kept, on] : kept;
}

/**
 * Closes tab `id`. When it's the one on screen, its neighbour shows: the next one to its right, else the one to its
 * left, else none (`next: null`). `next` is undefined when the one on screen stays.
 */
export function closeTab(ids: readonly TabId[], on: TabId | null, id: TabId): { ids: TabId[]; next?: TabId | null } {
  const at = ids.indexOf(id);
  if (at < 0) return { ids: [...ids] };
  const rest = ids.filter((x) => x !== id);
  if (id !== on) return { ids: rest };
  return { ids: rest, next: rest[at] ?? rest[at - 1] ?? null };
}

/** Closes every tab `keep` turns down; the one on screen closing, the nearest kept one to its right shows, else to its left. */
export function closeTabsWhere(ids: readonly TabId[], on: TabId | null, keep: (id: TabId, at: number) => boolean): { ids: TabId[]; next?: TabId | null } {
  const kept = ids.filter(keep);
  if (!on || kept.includes(on) || !ids.includes(on)) return { ids: kept };
  const at = ids.indexOf(on);
  const next = ids.slice(at + 1).find((x) => kept.includes(x)) ?? ids.slice(0, at).reverse().find((x) => kept.includes(x)) ?? null;
  return { ids: kept, next };
}

/** the tab `by` steps from the one on screen, round the ends (the first or last when none is on screen) */
export function cycleTab(ids: readonly TabId[], on: TabId | null, by: -1 | 1): TabId | undefined {
  if (!ids.length) return undefined;
  const at = on ? ids.indexOf(on) : -1;
  if (at < 0) return by > 0 ? ids[0] : ids[ids.length - 1];
  return ids[(at + by + ids.length) % ids.length];
}

/** a tab moved to `index` (dragged, or ⌥⇧← →), the others closing up round it */
export function moveTab(ids: readonly TabId[], id: TabId, index: number): TabId[] {
  if (!ids.includes(id)) return [...ids];
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(index, rest.length)), 0, id);
  return rest;
}

/** the ids in `before` missing from `after`, leaving out chats shown before the computer made them */
const removed = (before: readonly { id: string }[], after: readonly { id: string }[]): string[] => {
  const now = new Set(after.map((x) => x.id));
  return before.filter((x) => !x.id.startsWith('local:') && !now.has(x.id)).map((x) => x.id);
};
const added = (before: readonly { id: string }[], after: readonly { id: string }[]): boolean => {
  const had = new Set(before.map((x) => x.id));
  return after.some((x) => !x.id.startsWith('local:') && !had.has(x.id));
};

/**
 * The tabs of bots and rooms that went away between two looks at one computer's lists, dropped (deleted, or moved to
 * another computer). Lists that both lost and gained some are another computer's coming in, and drop nothing.
 */
export function dropGone(ids: readonly TabId[], before: Lists, after: Lists): TabId[] {
  const gone = new Set<TabId>();
  if (before.bots !== after.bots && !added(before.bots, after.bots)) for (const id of removed(before.bots, after.bots)) gone.add(botTab(id));
  if (before.groups !== after.groups && !added(before.groups, after.groups)) for (const id of removed(before.groups, after.groups)) gone.add(groupTab(id));
  return gone.size ? ids.filter((id) => !gone.has(id)) : [...ids];
}

/** what a computer opens on with no chat on screen: its tab on screen last, else its first open one; none when every tab was closed */
export function openingTab(saved: Saved | null, s: Lists): { botId: string | null; groupId: string | null } | undefined {
  if (!saved) return undefined;
  const id = [saved.on, ...saved.ids].find((x): x is TabId => !!x && tabExists(s, x));
  if (!id) return saved.ids.length ? undefined : { botId: null, groupId: null };
  const to = tabTarget(id)!;
  return 'botId' in to ? { botId: to.botId, groupId: null } : { botId: s.bots[0]?.id ?? null, groupId: to.groupId };
}

/* ---------- kept per computer, on this device ---------- */

export interface Saved { ids: TabId[]; on: TabId | null }
export const tabsKey = (computer: string): string => `appubot:chat-tabs:${computer}`;
type Store = Pick<Storage, 'getItem' | 'setItem'>;

export function readSaved(store: Store | undefined, computer: string): Saved | null {
  try {
    const v = JSON.parse(store?.getItem(tabsKey(computer)) ?? 'null') as Partial<Saved> | null;
    if (!v || !Array.isArray(v.ids)) return null;
    return { ids: v.ids.filter((x): x is TabId => typeof x === 'string' && !!tabTarget(x)), on: typeof v.on === 'string' ? v.on : null };
  } catch { return null; }
}
export function writeSaved(store: Store | undefined, computer: string, saved: Saved): void {
  try { store?.setItem(tabsKey(computer), JSON.stringify({ ids: saved.ids.filter((x) => !localCopy(x)), on: saved.on && !localCopy(saved.on) ? saved.on : null })); } catch { /* full or blocked: the tabs just aren't kept */ }
}

