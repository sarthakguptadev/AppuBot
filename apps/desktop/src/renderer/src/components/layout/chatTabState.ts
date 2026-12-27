// The open tabs. Where they show as a row (TAB_ROW: TabRow.tsx) each holds a place, a chat or any page, and its own way
// back and forward: opening something changes the tab on screen, or picks the tab it is open in already, and + makes a
// new one. In the desktop app, which has no row yet, every chat opened (the sidebar, Search, a notice, a link, back and
// forward) has one, for the keys that step through and close them. Closing the one on screen shows its neighbour, and
// the last one open can't be closed. Kept on this device for each computer; a deleted or moved bot's tab, or a deleted
// room's, leaves.
import { create } from 'zustand';
import { NARROW_PX } from '../../lib/narrowWidth';
import { TAB_ROW } from '../../lib/tabRow';
import { computerOnScreen, getState, listInFront, setOpeningPick, setState, ui, useStore, type AppState } from '../../lib/store';
import { useFileViewer } from '../../features/files/openedFile';
import { blankWorkflows, workflowIsThere } from '../../features/workflows/openWorkflows';
import type { History, Place } from './chatHistory';
import { EMPTY_ROW, closeTab, closeTabsWhere, cycleTab, dropGone, land, localCopy, moveTab, openPlace, openTab, openingPlace, openingTab, placeKey, readRow, readSaved, renameWorkflow, screenTab, shownTabs, stepRow, tabExists, tabOn, tabTarget, without, writeRow, writeSaved, type Row, type Saved, type Tab, type TabId } from './chatTabsModel';
import { placeOf, showPlace } from './places';

export { botTab, groupTab, tabTarget, type TabId } from './chatTabsModel';

const storage = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
/** `tabs`: each tab's place and history, in the row */
interface TabsState extends Saved { computer: string; tabs?: Row['tabs'] }
export const useChatTabs = create<TabsState>()(() => ({ computer: '', ids: [], on: null }));

const NO_TABS: Row['tabs'] = {};
const rowOf = (st: TabsState): Row => ({ ids: st.ids, on: st.on, tabs: st.tabs ?? NO_TABS });
const isLocal = (id: string | null | undefined): boolean => !!id?.startsWith('local:');
/** a place as it can be kept: a chat the computer hasn't made yet can't, and a blank workflow is Workflows */
const kept = (p: Place): Place | null => (isLocal(p.botId) && !p.page ? null
  : p.workflowId && blankWorkflows.has(p.workflowId) ? { ...p, workflowId: null }
  : isLocal(p.threadId) ? { ...p, threadId: null } : p);

/** whether a place is there to show, on the computer's lists as they are now */
export const placeExists = (s: Pick<AppState, 'bots' | 'groups' | 'threads'>) => (p: Place): boolean => (p.page ? !p.workflowId || workflowIsThere(p.workflowId)
  : p.groupId ? s.groups.some((g) => g.id === p.groupId)
  : p.threadId ? s.threads.some((t) => t.id === p.threadId) : !!p.botId && s.bots.some((b) => b.id === p.botId));
/** whether a tab's chat or page is (its thread aside: the chat opens on another) */
const tabIsThere = (s: Pick<AppState, 'bots' | 'groups' | 'threads'>, p: Place): boolean => placeExists(s)(p.page || p.groupId ? p : { ...p, threadId: null });

const stateOf = (computer: string, row: Row): TabsState => ({ computer, ids: [...row.ids], on: row.on, tabs: row.tabs });
const loadFor = (computer: string): TabsState => (TAB_ROW
  ? stateOf(computer, readRow(storage(), computer) ?? EMPTY_ROW)
  : { computer, ...(readSaved(storage(), computer) ?? { ids: [], on: null }) });
/** another computer's tabs as last read, before any are put */
let read: TabsState | null = null;
function put(next: TabsState): void {
  read = null;
  const cur = useChatTabs.getState();
  if (cur.computer === next.computer && cur.on === next.on && cur.tabs === next.tabs && cur.ids.join('\n') === next.ids.join('\n')) return;
  useChatTabs.setState(next, true);
  if (TAB_ROW) writeRow(storage(), next.computer, rowOf(next), kept); else writeSaved(storage(), next.computer, next);
}
/** the tabs of the computer on screen (read from this device the first time it's asked for) */
function current(): TabsState {
  const computer = computerOnScreen();
  const st = useChatTabs.getState();
  if (st.computer === computer) return st;
  // the same answer until something is put, however often it's asked
  if (read?.computer !== computer) read = loadFor(computer);
  return read;
}
const putRow = (row: Row): void => put(stateOf(computerOnScreen(), row));

// a computer's hello with no chat on screen opens on its tab on screen last (lib/store.ts hydrate); a phone starts from
// its list, never in a page
setOpeningPick((lists) => {
  const computer = computerOnScreen();
  const row = TAB_ROW ? readRow(storage(), computer) : null;
  if (!row) return openingTab(readSaved(storage(), computer), lists);
  return openingPlace(row, lists, (p) => (p.groupId ? lists.groups.some((g) => g.id === p.groupId) : lists.bots.some((b) => b.id === p.botId)), window.innerWidth <= NARROW_PX);
});

let named = 0;
const newName = (): TabId => `t:${Date.now().toString(36)}${(named++).toString(36)}`;
/** a place was just shown by the row itself: what the store makes of it is no step of the person's */
let settling = false;

function show(row: Row): void {
  putRow(row);
  const at = row.on ? row.tabs[row.on]?.at : undefined;
  if (!at) return;
  settling = true;
  showPlace(at);
  // nothing to hear about when it was on screen already
  queueMicrotask(() => { settling = false; });
}

/** the computer on screen, once its lists were there to show a tab from */
let arrivedAt: string | null = null;
/** the row's look at what changed: the tab on screen follows it */
function follow(s: AppState, prev: AppState | null, switched: boolean): void {
  if (!s.hydrated) return;
  let row = rowOf(current());
  if (switched) {
    arrivedAt = null;
    // the workflow on screen was the computer's before
    if (s.workflowId && !Object.values(row.tabs).some((t) => t.at.workflowId === s.workflowId)) { setState({ workflowId: null }); s = getState(); }
  }
  // a phone's list is in front: nothing was opened
  if (listInFront(s) && !s.mainPage) { putRow(row); return; }
  const to = placeOf(s);
  const at = row.on ? row.tabs[row.on]?.at : undefined;
  // a computer comes on screen on its tab on screen last, whatever chat its lists opened on (a page asked for wins)
  const arrives = arrivedAt !== computerOnScreen();
  if (s.bots.length || s.groups.length || s.mainPage) arrivedAt = computerOnScreen();
  if (arrives && at && (!s.mainPage || placeKey(at) === placeKey(to)) && !(s.narrow && at.page) && tabIsThere(s, at)) { show(row); return; }
  row = land(row, to, newName, settling);
  if (prev && !switched) {
    const chats = row.ids.flatMap((id) => { const p = row.tabs[id]!.at; const k = p.page ? null : placeKey(p); return k && id !== row.on ? [[id, k] as const] : []; });
    const stay = new Set(dropGone(chats.map(([, k]) => k), prev, s));
    row = without(row, chats.flatMap(([id, k]) => (stay.has(k) ? [] : [id])));
  }
  putRow(row);
}

let watching: (() => void) | null = null;

/**
 * Starts keeping the tabs (once): what is on screen goes into them, gone bots and rooms leave. What changed is looked at
 * once the change is done, so a switch of computer (its lists and its name change together) reads as one.
 */
export function watchChatTabs(): () => void {
  if (watching) return watching;
  let before: AppState | null = null;
  let due = false;
  let computer: string | null = null;
  const look = () => {
    const prev = before;
    before = null;
    due = false;
    const s = getState();
    const now = computerOnScreen();
    const switched = now !== computer;
    computer = now;
    if (TAB_ROW) { follow(s, prev, switched); return; }
    let st = current();
    if (prev && !switched) st = { ...st, ids: dropGone(st.ids, prev, s) };
    const on = screenTab(s);
    if (on && (tabExists(s, on) || localCopy(on))) st = { ...st, ids: localCopy(on) ? st.ids : openTab(st.ids, on), on };
    else if (!s.mainPage && !s.selectedBotId && !s.selectedGroupId && s.hydrated) st = { ...st, on: null };
    put(st);
  };
  const soon = () => { if (!due) { due = true; queueMicrotask(look); } };
  const offStore = useStore.subscribe((_s, prev) => { before ??= prev; soon(); });
  const offFile = TAB_ROW ? useFileViewer.subscribe(soon) : () => undefined;
  look();
  watching = () => { offStore(); offFile(); watching = null; arrivedAt = null; };
  return watching;
}

/** the tabs as drawn now, and the one on screen */
export function tabsNow(s: AppState = getState()): { ids: TabId[]; on: TabId | null } {
  if (TAB_ROW) { const row = rowOf(current()); return { ids: drawn(row, s), on: row.on }; }
  const on = screenTab(s);
  return { ids: shownTabs(current().ids, s, on), on };
}
/** the row's tabs whose chat or workflow still exists, and always the one on screen */
const drawn = (row: Row, s: AppState): TabId[] => row.ids.filter((id) => id === row.on || tabIsThere(s, row.tabs[id]!.at));

/** the tab a bot or room (`botTab`, `groupTab`) is open in */
export const tabShowing = (chat: TabId): TabId | undefined => (TAB_ROW ? tabOn(rowOf(current()), chat) : chat);

/** Shows a tab (`null`: no chat open). */
export function showTab(id: TabId | null): void {
  if (TAB_ROW) { const row = rowOf(current()); if (id && row.tabs[id]) show({ ...row, on: id }); return; }
  const to = id ? tabTarget(id) : null;
  if (!to) { setState({ selectedBotId: null, selectedGroupId: null, selectedThreadId: null, rightOpen: false }); return; }
  if ('botId' in to) ui.selectBot(to.botId);
  else ui.selectGroup(to.groupId);
}

function settle(r: { ids: TabId[]; next?: TabId | null }): void {
  const st = current();
  if (TAB_ROW) {
    const row = rowOf(st);
    // (tabs of what isn't there now aren't drawn, and stay where they are)
    const s = getState();
    const gone = drawn(row, s).filter((id) => !r.ids.includes(id));
    const left = without(row, gone);
    const next = { ...left, ids: [...r.ids, ...left.ids.filter((id) => !r.ids.includes(id))], on: r.next === undefined ? left.on : r.next };
    if (r.next) show(next); else putRow(next);
    return;
  }
  put({ ...st, ids: r.ids.filter((x) => !localCopy(x)) });
  if (r.next !== undefined) showTab(r.next);
}

export function closeChatTab(id: TabId): void {
  const t = tabsNow();
  // the last open one stays
  if (t.ids.length < 2) return;
  settle(closeTab(t.ids, t.on, id));
}
export function closeOtherChatTabs(id: TabId): void { const t = tabsNow(); settle(closeTabsWhere(t.ids, t.on, (x) => x === id)); }
export function closeChatTabsRight(id: TabId): void {
  const t = tabsNow();
  const at = t.ids.indexOf(id);
  if (at >= 0) settle(closeTabsWhere(t.ids, t.on, (_, i) => i <= at));
}
export function moveChatTab(id: TabId, index: number): void { const t = tabsNow(); settle({ ids: moveTab(t.ids, id, index) }); }
/** ⌃Tab and ⌃⇧Tab: the next or previous tab, round the ends */
export function cycleChatTab(by: -1 | 1): void {
  const t = tabsNow();
  const to = cycleTab(t.ids, t.on, by);
  if (to && to !== t.on) showTab(to);
}

/* ---------- the row's own ---------- */

/** +: a new tab, where something is picked to open in it */
export function openNewTab(): void {
  const s = getState();
  show(openPlace(rowOf(current()), { page: 'start', botId: s.selectedBotId, groupId: null, threadId: null }, newName));
}

/** the tab on screen's place and history (undefined before there is one) */
export function tabInFront(): Tab | undefined { const row = rowOf(current()); return row.on ? row.tabs[row.on] : undefined; }
export const historyInFront = (): History | undefined => tabInFront()?.history;
export function stepTab(dir: 'back' | 'forward'): void {
  const next = stepRow(rowOf(current()), dir, placeExists(getState()));
  if (next) show(next);
}

/** a blank workflow was saved under a new id */
export function workflowSaved(from: string, to: string): void {
  if (!TAB_ROW) return;
  putRow(renameWorkflow(rowOf(current()), from, to));
  if (getState().workflowId === from) setState({ workflowId: to });
}
/** Workflow `id` was deleted: its tab closes and the one beside it shows; false when its tab is the only one. */
export function closeWorkflowTab(id: string): boolean {
  const tab = tabOn(rowOf(current()), `w:${id}`);
  if (!tab || tabsNow().ids.length < 2) return false;
  closeChatTab(tab);
  return true;
}
/** Drops the tabs behind the one on screen whose workflow is gone, once the list says so. */
export function dropGoneWorkflows(): void {
  const row = rowOf(current());
  const gone = row.ids.filter((id) => { const w = row.tabs[id]!.at.workflowId; return id !== row.on && !!w && !workflowIsThere(w); });
  if (gone.length) putRow(without(row, gone));
}

/** The row's tabs as drawn, each with its place, and the one on screen. */
export function useTabRow(): { tabs: { id: TabId; at: Place }[]; on: TabId | null } {
  const st = useChatTabs((x) => x);
  const key = useStore((s) => (st.computer === computerOnScreen() ? drawn(rowOf(st), s).join('\n') : ''));
  return { tabs: key ? key.split('\n').map((id) => ({ id, at: st.tabs![id]!.at })) : [], on: st.on };
}
