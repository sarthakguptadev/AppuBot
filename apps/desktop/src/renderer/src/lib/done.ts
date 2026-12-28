// What the desktop app says in a notice and the web app doesn't. The person's own action that worked: the page itself
// shows it, and a notice's Undo is ⌘Z / Ctrl+Z instead (components/layout/MainLayout.tsx). And what happened without
// them: the chat it was in, the marks on its row and tab, or its own page has it.
import { IS_WEB } from './platform';
import { computerOnScreen, getState, pushToast } from './store';

interface Offer { place: string; until: number; undo: () => void }
let offers: Offer[] = [];

/** where the person is: what was done on another page, or in another bot's chat, isn't undone from here */
function place(): string {
  const s = getState();
  return [computerOnScreen(), s.mainPage, s.selectedBotId, s.selectedGroupId, s.settingsSection !== null].join('|');
}
const here = (): Offer[] => { const at = place(); return offers.filter((o) => o.place === at && Date.now() < o.until); };

/**
 * Says the person's own action worked: a notice on the desktop, nothing on the web, where ⌘Z runs `undo`, for `forMs`
 * when it can't be undone for good (after that ⌘Z does nothing).
 */
export function pushDone(toast: Parameters<typeof pushToast>[0], undo?: () => void, forMs = Infinity): void {
  if (!IS_WEB) pushToast(toast);
  else if (undo) offers = [...here(), { place: place(), until: Date.now() + forMs, undo }];
}

/** Something happened that the person didn't press for: a notice on the desktop, nothing on the web. */
export function pushNews(toast: Parameters<typeof pushToast>[0]): string {
  return IS_WEB ? '' : pushToast(toast);
}

export const canUndoHere = (): boolean => here().length > 0;

/** Takes back the last thing done here that has an undo. */
export function undoHere(): void {
  const mine = here();
  const last = mine.pop();
  offers = mine;
  last?.undo();
}
