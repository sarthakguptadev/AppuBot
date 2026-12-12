// Moving between chats and pages from the keyboard, the mouse and the top bar's arrows (MainLayout.tsx, PageHeader.tsx):
// back and forward through the places opened (chatHistory.ts), and the previous or next chat in the sidebar's list.
import { useSyncExternalStore } from 'react';
import { getState, ui, useStore, type AppState, type MainPage } from '../../lib/store';
import { EMPTY_HISTORY, samePlace, step, visit, type History, type Place } from './chatHistory';

/** ⌘[ and ⌘] on a Mac, Alt+← and Alt+→ elsewhere (mirrored when the interface reads right to left) */
export function historyKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac: boolean, rtl = false): 'back' | 'forward' | undefined {
  if (e.shiftKey) return undefined;
  if (mac) {
    if (!e.metaKey || e.ctrlKey || e.altKey) return undefined;
    return e.key === '[' ? 'back' : e.key === ']' ? 'forward' : undefined;
  }
  if (!e.altKey || e.ctrlKey || e.metaKey) return undefined;
  const left = rtl ? 'forward' : 'back';
  return e.key === 'ArrowLeft' ? left : e.key === 'ArrowRight' ? (left === 'back' ? 'forward' : 'back') : undefined;
}

/** the mouse's own back and forward buttons */
export const historyButton = (button: number): 'back' | 'forward' | undefined => (button === 3 ? 'back' : button === 4 ? 'forward' : undefined);

/** ⌥⇧↑ and ⌥⇧↓: the chat above or below the one on screen in the list */
export function chatStepKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): -1 | 1 | undefined {
  if (!e.altKey || !e.shiftKey || e.metaKey || e.ctrlKey) return undefined;
  return e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : undefined;
}

/** The row to open for a step of `by` from the current one (the first or last when none is current); none past an end. */
export function chatRowAt<T>(rows: readonly T[], current: (row: T) => boolean, by: -1 | 1): T | undefined {
  if (!rows.length) return undefined;
  const at = rows.findIndex(current);
  if (at < 0) return by > 0 ? rows[0] : rows[rows.length - 1];
  return rows[at + by];
}

export const placeOf = (s: Pick<AppState, 'mainPage' | 'selectedBotId' | 'selectedGroupId' | 'selectedThreadId'>): Place => ({
  page: s.mainPage, botId: s.selectedBotId, groupId: s.selectedGroupId, threadId: s.selectedGroupId ? null : s.selectedThreadId,
});

let history: History = EMPTY_HISTORY;
let moving = false;
let watching: (() => void) | null = null;
const heard = new Set<() => void>();
const changed = (h: History): void => { history = h; for (const f of heard) f(); };

/** Starts keeping the history of this window's chats and pages (once). */
export function watchChatHistory(): () => void {
  watching ??= useStore.subscribe((s, prev) => {
    const to = placeOf(s);
    const from = placeOf(prev);
    if (samePlace(to, from) || moving) return;
    changed(visit(history, from, to));
  });
  return () => { watching?.(); watching = null; changed(EMPTY_HISTORY); };
}

const exists = (s: AppState) => (p: Place): boolean => (p.page ? true : p.groupId ? s.groups.some((g) => g.id === p.groupId)
  : p.threadId ? s.threads.some((t) => t.id === p.threadId) : !!p.botId && s.bots.some((b) => b.id === p.botId));

/** Whether a step back (or forward) has somewhere to go. */
export const canGoHistory = (dir: 'back' | 'forward', s: AppState = getState()): boolean => !!step(history, placeOf(s), dir, exists(s));

/** The top bar's arrows: whether each has somewhere to go, kept up as the history and the place on screen change. */
export function useHistoryCan(): { back: boolean; forward: boolean } {
  const h = useSyncExternalStore((f) => { heard.add(f); return () => heard.delete(f); }, () => history, () => history);
  const can = useStore((s) => `${+!!step(h, placeOf(s), 'back', exists(s))}${+!!step(h, placeOf(s), 'forward', exists(s))}`);
  return { back: can[0] === '1', forward: can[1] === '1' };
}

/** Back or forward one place: a chat, or a page in the chat's place. */
export function goHistory(dir: 'back' | 'forward'): void {
  const s = getState();
  const here = placeOf(s);
  const next = step(history, here, dir, exists(s));
  if (!next) return;
  changed(next.history);
  const { to } = next;
  moving = true;
  try {
    if (to.page) ui.openPage(to.page as MainPage);
    else if (s.mainPage && samePlace(to, { ...here, page: null })) ui.closePage();
    else if (to.groupId) {
      if (to.botId && to.botId !== s.selectedBotId) ui.selectBot(to.botId);
      ui.selectGroup(to.groupId);
    } else if (to.threadId) ui.openThread(to.threadId);
    else ui.selectBot(to.botId);
  } finally { moving = false; }
}

/** Opens the chat above or below the one on screen in the sidebar's list (as it is drawn, pinned ones first). */
export function stepChat(by: -1 | 1): void {
  const rows = [...document.querySelectorAll<HTMLButtonElement>('button[data-chat-row]')].filter((b) => b.offsetParent !== null);
  chatRowAt(rows, (b) => b.getAttribute('aria-current') === 'true', by)?.click();
}
