// The chats open as tabs in the chat's top bar (ChatTabs.tsx): the bots and group rooms opened, in their order, and
// the one on screen. Opening a chat from anywhere (the sidebar, Search, a notice, a link, back and forward) adds its tab
// at the end, or picks it when it's open already; closing the one on screen shows its neighbour, and closing the last
// leaves no chat open. Kept on this device for each computer; a deleted or moved bot's tab, or a deleted room's, leaves.
import { create } from 'zustand';
import { computerOnScreen, getState, setOpeningPick, setState, ui, useStore, type AppState } from '../../lib/store';
import { closeTab, closeTabsWhere, cycleTab, dropGone, localCopy, moveTab, openTab, openingTab, readSaved, screenTab, shownTabs, tabExists, tabTarget, writeSaved, type Saved, type TabId } from './chatTabsModel';

export { botTab, groupTab, tabTarget, type TabId } from './chatTabsModel';

const storage = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);
interface TabsState extends Saved { computer: string }
export const useChatTabs = create<TabsState>()(() => ({ computer: '', ids: [], on: null }));

const loadFor = (computer: string): TabsState => ({ computer, ...(readSaved(storage(), computer) ?? { ids: [], on: null }) });
function put(next: TabsState): void {
  const cur = useChatTabs.getState();
  if (cur.computer === next.computer && cur.on === next.on && cur.ids.join('\n') === next.ids.join('\n')) return;
  useChatTabs.setState(next, true);
  writeSaved(storage(), next.computer, next);
}
/** the tabs of the computer on screen (read from this device the first time it's asked for) */
function current(): TabsState {
  const computer = computerOnScreen();
  const st = useChatTabs.getState();
  return st.computer === computer ? st : loadFor(computer);
}

// a computer's hello with no chat on screen opens on its tab on screen last (lib/store.ts hydrate)
setOpeningPick((lists) => openingTab(readSaved(storage(), computerOnScreen()), lists));

let watching: (() => void) | null = null;

/**
 * Starts keeping the tabs (once): the chat on screen joins them, gone bots and rooms leave. What changed is looked at
 * once the change is done, so a switch of computer (its lists and its name change together) reads as one.
 */
export function watchChatTabs(): () => void {
  if (watching) return watching;
  let before: AppState | null = null;
  let computer = computerOnScreen();
  const look = () => {
    const prev = before;
    before = null;
    const s = getState();
    const now = computerOnScreen();
    const switched = now !== computer;
    computer = now;
    let st = current();
    if (prev && !switched) st = { ...st, ids: dropGone(st.ids, prev, s) };
    const on = screenTab(s);
    if (on && (tabExists(s, on) || localCopy(on))) st = { ...st, ids: localCopy(on) ? st.ids : openTab(st.ids, on), on };
    else if (!s.mainPage && !s.selectedBotId && !s.selectedGroupId && s.hydrated) st = { ...st, on: null };
    put(st);
  };
  const offStore = useStore.subscribe((_s, prev) => {
    if (before) return;
    before = prev;
    queueMicrotask(look);
  });
  look();
  watching = () => { offStore(); watching = null; };
  return watching;
}

/** the tabs as drawn now, and the one on screen */
export function tabsNow(s: AppState = getState()): { ids: TabId[]; on: TabId | null } {
  const on = screenTab(s);
  return { ids: shownTabs(current().ids, s, on), on };
}

/** Shows a tab's chat (`null`: no chat open). */
export function showTab(id: TabId | null): void {
  const to = id ? tabTarget(id) : null;
  if (!to) { setState({ selectedBotId: null, selectedGroupId: null, selectedThreadId: null, rightOpen: false }); return; }
  if ('botId' in to) ui.selectBot(to.botId);
  else ui.selectGroup(to.groupId);
}

function settle(r: { ids: TabId[]; next?: TabId | null }): void {
  const st = current();
  put({ ...st, ids: r.ids.filter((x) => !localCopy(x)) });
  if (r.next !== undefined) showTab(r.next);
}

export function closeChatTab(id: TabId): void { const t = tabsNow(); settle(closeTab(t.ids, t.on, id)); }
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

/** Re-renders with the tabs drawn and the one on screen (`here`, the chat the header shows). */
export function useChatTabsNow(here: TabId): { ids: TabId[]; on: TabId | null } {
  useChatTabs((x) => x);
  const key = useStore((s) => {
    const on = here;
    const st = useChatTabs.getState();
    return [on ?? '', ...shownTabs(st.computer === computerOnScreen() ? st.ids : [], s, on)].join('\n');
  });
  const [on, ...ids] = key.split('\n');
  return { ids, on: on || null };
}
