// The open tabs, as plain data (tested on its own): in what order, the one on screen, closing (its neighbour shows),
// stepping, moving, the tabs of bots and rooms that went away, and how they're kept on this device for each computer.
// Where the tabs show as a row (TAB_ROW, the web) each one holds any place, a chat or a page, with its own way back and
// forward (`Row`, at the end); the desktop app, until it has the row, keeps one for every chat opened, named by its chat.
import type { AppState, MainPage } from '../../lib/store';
import { EMPTY_HISTORY, samePlace, step, visit, type History, type Place } from './chatHistory';

/** a tab: `b:<bot id>` or `g:<group id>`, or in the row a name of its own */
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


/* ---------- the row: each tab with its own place and history ---------- */

export interface Tab { at: Place; history: History }
export interface Row { ids: readonly TabId[]; on: TabId | null; tabs: Readonly<Record<TabId, Tab>> }
export const EMPTY_ROW: Row = { ids: [], on: null, tabs: {} };

/** what a tab is open on, the same for two tabs on one thing: the chat (whichever of its threads), the page, the workflow; null with nothing on screen */
export function placeKey(p: Place): string | null {
  if (p.page) return p.page === 'workflows' && p.workflowId ? `w:${p.workflowId}` : `p:${p.page}`;
  return p.groupId ? groupTab(p.groupId) : p.botId ? botTab(p.botId) : null;
}
/** a place that only stands for what comes in it: a new tab, or Workflows before it has picked one */
const waiting = (p: Place): boolean => p.page === 'start' || (p.page === 'workflows' && !p.workflowId);
/** `to` is `from` with what it lacked: a bot's chat now that its thread is known, Workflows with the one it picked */
const filledIn = (from: Place, to: Place): boolean => (from.page === 'workflows' && to.page === 'workflows' && !from.workflowId)
  || (placeKey(from) === placeKey(to) && !from.page && !from.groupId && !from.threadId);

const withTab = (row: Row, id: TabId, tab: Tab): Row => ({ ...row, tabs: { ...row.tabs, [id]: tab } });
const go = (tab: Tab, to: Place): Tab => (samePlace(tab.at, to) ? tab : { at: to, history: filledIn(tab.at, to) ? tab.history : visit(tab.history, tab.at, to) });
export function without(row: Row, ids: readonly TabId[]): Row {
  if (!ids.length) return row;
  const tabs = { ...row.tabs };
  for (const id of ids) delete tabs[id];
  return { ids: row.ids.filter((x) => !ids.includes(x)), on: row.on && ids.includes(row.on) ? null : row.on, tabs };
}
export const tabOn = (row: Row, key: string | null): TabId | undefined => (key === null ? undefined : row.ids.find((id) => placeKey(row.tabs[id]!.at) === key));

/**
 * What is on screen changed to `to`. Open in another tab already, that one is picked (and a tab with nothing opened in
 * it yet goes); else the tab on screen goes there, the place it leaves on its way back. `settle`: the change is only how
 * a place just shown turned out (the thread it opened on), so nothing is left behind.
 */
export function land(row: Row, to: Place, name: () => TabId, settle = false): Row {
  const key = placeKey(to);
  if (key === null) return row;
  const cur = row.on ? row.tabs[row.on] : undefined;
  if (!row.on || !cur) {
    const open = tabOn(row, key);
    if (open) return { ...withTab(row, open, go(row.tabs[open]!, to)), on: open };
    const id = name();
    return { ids: [...row.ids, id], on: id, tabs: { ...row.tabs, [id]: { at: to, history: EMPTY_HISTORY } } };
  }
  if (samePlace(cur.at, to)) return row;
  if (settle) return withTab(row, row.on, { ...cur, at: to });
  if (placeKey(cur.at) !== key) {
    const open = row.ids.find((id) => id !== row.on && placeKey(row.tabs[id]!.at) === key);
    if (open) return { ...withTab(waiting(cur.at) ? without(row, [row.on]) : row, open, go(row.tabs[open]!, to)), on: open };
  }
  return withTab(row, row.on, go(cur, to));
}

/** A tab of its own at the end for `to`, or the one already open on it. */
export function openPlace(row: Row, to: Place, name: () => TabId): Row {
  const open = tabOn(row, placeKey(to));
  if (open) return { ...row, on: open };
  const id = name();
  return { ids: [...row.ids, id], on: id, tabs: { ...row.tabs, [id]: { at: to, history: EMPTY_HISTORY } } };
}

/** The tab on screen one step back or forward, past places that are gone; undefined with nowhere to go. */
export function stepRow(row: Row, dir: 'back' | 'forward', exists: (p: Place) => boolean): Row | undefined {
  const cur = row.on ? row.tabs[row.on] : undefined;
  const next = cur && step(cur.history, cur.at, dir, exists);
  return next && row.on ? withTab(row, row.on, { at: next.to, history: next.history }) : undefined;
}

/** Workflow `from` goes by the id `to` now (a blank one was saved), in every tab and every way back. */
export function renameWorkflow(row: Row, from: string, to: string): Row {
  const at = (p: Place): Place => (p.workflowId === from ? { ...p, workflowId: to } : p);
  return { ...row, tabs: Object.fromEntries(Object.entries(row.tabs).map(([id, t]) => [id, { at: at(t.at), history: { back: t.history.back.map(at), forward: t.history.forward.map(at) } }])) };
}

export const rowKey = (computer: string): string => `appubot:tabs:${computer}`;
const isId = (v: unknown): v is string => typeof v === 'string' && !!v;
function readPlace(v: unknown): Place | null {
  const p = v as Partial<Place> | null;
  if (!p || typeof p !== 'object') return null;
  const id = (x: unknown) => (isId(x) ? x : null);
  const file = p.file && typeof p.file === 'object' && p.file.file && isId(p.file.file.id) && isId(p.file.file.name) ? p.file : null;
  const at: Place = { page: id(p.page), botId: id(p.botId), groupId: id(p.groupId), threadId: id(p.threadId), ...(isId(p.workflowId) ? { workflowId: p.workflowId } : {}), ...(file ? { file } : {}) };
  return placeKey(at) ? at : null;
}
const places = (v: unknown): Place[] => (Array.isArray(v) ? v.flatMap((x) => readPlace(x) ?? []) : []);

export function readRow(store: Store | undefined, computer: string): Row | null {
  try {
    const v = JSON.parse(store?.getItem(rowKey(computer)) ?? 'null') as { on?: unknown; tabs?: unknown } | null;
    if (!v || !Array.isArray(v.tabs)) return null;
    let row = EMPTY_ROW;
    let on = isId(v.on) ? v.on : null;
    for (const x of v.tabs as { id?: unknown; at?: unknown; back?: unknown; forward?: unknown }[]) {
      const at = readPlace(x?.at);
      if (!at || !isId(x.id) || row.tabs[x.id]) continue;
      const twin = tabOn(row, placeKey(at));
      if (twin) { if (on === x.id) on = twin; continue; }
      row = { ids: [...row.ids, x.id], on: null, tabs: { ...row.tabs, [x.id]: { at, history: { back: places(x.back), forward: places(x.forward) } } } };
    }
    return { ...row, on: on && row.tabs[on] ? on : null };
  } catch { return null; }
}
/** `kept`: the place as it can be kept (one the computer doesn't have yet has none) */
export function writeRow(store: Store | undefined, computer: string, row: Row, kept: (p: Place) => Place | null): void {
  const list = (ps: readonly Place[]) => ps.flatMap((p) => kept(p) ?? []);
  try {
    store?.setItem(rowKey(computer), JSON.stringify({
      on: row.on,
      tabs: row.ids.flatMap((id) => { const { at, history } = row.tabs[id]!; const p = kept(at); return p ? [{ id, at: p, back: list(history.back), forward: list(history.forward) }] : []; }),
    }));
  } catch { /* full or blocked: the tabs just aren't kept */ }
}

/** what a computer opens on: the place of its tab on screen last, else of its first open one that is there (`chatsOnly`: a chat's) */
export function openingPlace(row: Row, s: Lists, exists: (p: Place) => boolean, chatsOnly = false): { botId: string | null; groupId: string | null; threadId?: string | null; page?: MainPage; workflowId?: string | null } | undefined {
  const at = [row.on, ...row.ids].flatMap((id) => (id ? row.tabs[id]?.at ?? [] : [])).find((p) => (p.page ? !chatsOnly : exists(p)));
  if (!at) return undefined;
  const bot = s.bots.some((b) => b.id === at.botId) ? at.botId : s.bots[0]?.id ?? null;
  if (at.page) return { botId: bot, groupId: null, page: at.page as MainPage, workflowId: at.workflowId ?? null };
  return { botId: bot, groupId: at.groupId, threadId: at.threadId };
}
