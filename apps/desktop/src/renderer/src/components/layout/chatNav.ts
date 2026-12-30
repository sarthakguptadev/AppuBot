// Moving between chats and pages from the keyboard, the mouse and the top bar's arrows (MainLayout.tsx, PageHeader.tsx):
// back and forward through the places opened (chatHistory.ts), and the previous or next chat in the sidebar's list.
import { useSyncExternalStore } from 'react';
import { getState, useStore, type AppState } from '../../lib/store';
import { EMPTY_HISTORY, step, type History } from './chatHistory';
import { historyInFront, placeExists as exists, stepTab, useChatTabs } from './chatTabState';
import { placeOf } from './places';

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

/** the way back and forward of the tab on screen (chatTabState.ts) */
const historyNow = (): History => historyInFront() ?? EMPTY_HISTORY;
const hear = (f: () => void): (() => void) => useChatTabs.subscribe(f);

/** Whether a step back (or forward) has somewhere to go. */
export const canGoHistory = (dir: 'back' | 'forward', s: AppState = getState()): boolean => !!step(historyNow(), placeOf(s), dir, exists(s));

/** The top bar's arrows: whether each has somewhere to go, kept up as the history and the place on screen change. */
export function useHistoryCan(): { back: boolean; forward: boolean } {
  const h = useSyncExternalStore(hear, historyNow, historyNow);
  const can = useStore((s) => `${+!!step(h, placeOf(s), 'back', exists(s))}${+!!step(h, placeOf(s), 'forward', exists(s))}`);
  return { back: can[0] === '1', forward: can[1] === '1' };
}
/** The workflow a step back shows, if it is one. */
export function workflowBehind(): string | undefined { const s = getState(); return step(historyNow(), placeOf(s), 'back', exists(s))?.to.workflowId ?? undefined; }

/** Back or forward one place: a chat, or a page in the chat's place. */
export const goHistory = (dir: 'back' | 'forward'): void => stepTab(dir);

/** Out of a page (Escape): a step back in its tab. */
export const leavePage = (): void => stepTab('back');

/** Opens the chat above or below the one on screen in the sidebar's list (as it is drawn, pinned ones first). */
export function stepChat(by: -1 | 1): void {
  const rows = [...document.querySelectorAll<HTMLButtonElement>('button[data-chat-row]')].filter((b) => b.offsetParent !== null);
  chatRowAt(rows, (b) => b.getAttribute('aria-current') === 'true', by)?.click();
}
