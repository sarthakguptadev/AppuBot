// The person's own action that worked is not said: the page itself shows it, and what can be taken back is taken back with
// ⌘Z / Ctrl+Z (components/layout/MainLayout.tsx). What happened without them isn't either: the chat it was in, the marks
// on its row and tab, or its own page has it.
import { computerOnScreen, getState, type pushToast } from './store';

interface Offer { place: string; until: number; undo: () => void }
let offers: Offer[] = [];

/** where the person is: what was done on another page, or in another bot's chat, isn't undone from here */
function place(): string {
  const s = getState();
  return [computerOnScreen(), s.mainPage, s.selectedBotId, s.selectedGroupId, s.settingsSection !== null].join('|');
}
const here = (): Offer[] => { const at = place(); return offers.filter((o) => o.place === at && Date.now() < o.until); };

/**
 * The person's own action worked (`what`, which the page shows): ⌘Z runs `undo`, for `forMs` when it can't be undone for
 * good (after that ⌘Z does nothing).
 */
export function pushDone(_what: Parameters<typeof pushToast>[0], undo?: () => void, forMs = Infinity): void {
  if (undo) offers = [...here(), { place: place(), until: Date.now() + forMs, undo }];
}

export const canUndoHere = (): boolean => here().length > 0;

/** Takes back the last thing done here that has an undo. */
export function undoHere(): void {
  const mine = here();
  const last = mine.pop();
  offers = mine;
  last?.undo();
}
