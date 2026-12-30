// A workflow deleted here is gone from this window in the frame Delete is pressed: out of the list, and so out of its
// count, the tabs, search and the rail's mark. For as long as its notice is up it can be brought back; the computer is
// told once the notice goes, whichever way it goes (its time, its ✕, another page or chat, the window closing). Several
// deleted in a row each have their own notice. A delete the connection cut off goes again when the connection is back.
import { computerOnScreen, dismissToast, getState, pushToast, setState, useStore } from '../../lib/store';
import { NOWHERE, useSaid } from '../../lib/said';
import { t } from '../../lib/i18n';
import { dropWorkflowTab, tabShowing } from '../../components/layout/chatTabState';
import { goHistory, workflowBehind } from '../../components/layout/chatNav';
import { deleteWorkflow, forgetTakenOut, onWorkflowGone, putBack, refreshWorkflows, saveWorkflow, takeOut } from './workflowsClient';

/** how long a deleted workflow can be brought back */
const DELETE_UNDO_MS = 8000;
const RETRY_MS = 1000;
/** the deletes the window closed on: they go again as it opens, in case the last word didn't get out */
const LEFT_KEY = 'appubot:workflows-deleted';

interface Leaving {
  id: string;
  computer: string;
  /** its notice; none once it can't be brought back */
  toast?: string;
  /** what the page moved on to */
  movedTo?: string | null;
  /** from before the window was opened */
  left?: boolean;
  /** it starts itself and is paused meanwhile: the pause's own answer */
  held?: Promise<unknown>;
  sending?: boolean;
}
const leaving = new Map<string, Leaving>();

const online = (computer: string): boolean => getState().conn === 'connected' && computerOnScreen() === computer;
/** resolves once `computer` is on screen and answers */
const whenOnline = (computer: string): Promise<void> => new Promise((resolve) => {
  if (online(computer)) { resolve(); return; }
  const off = useStore.subscribe(() => { if (online(computer)) { off(); resolve(); } });
});

/** on screen again: in the tab it had, or a step back in the one that moved on from it */
function open(id: string): void {
  if (getState().mainPage === 'workflows' && !tabShowing(`w:${id}`) && workflowBehind() === id) goHistory('back');
  else setState({ workflowId: id });
}

/** in the list again as it was, on again if it was only paused for the while */
function bringBack(x: Leaving): void {
  putBack(x.id, x.held?.then(() => whenOnline(x.computer)).then(() => saveWorkflow(x.id, { enabled: true })));
}

/** its notice has gone: the computer is told */
async function send(x: Leaving): Promise<void> {
  if (x.sending) return;
  x.sending = true;
  x.toast = undefined;
  for (;;) {
    if (x.left) await whenOnline(x.computer);
    const r = computerOnScreen() === x.computer ? await deleteWorkflow(x.id, x.left) : 'offline';
    if (leaving.get(x.id) !== x) return;
    if (r === 'offline') { await new Promise((again) => setTimeout(again, RETRY_MS)); await whenOnline(x.computer); continue; }
    leaving.delete(x.id);
    // refused: it is back, and on screen again if the person is still where the delete left them
    if (x.left) { await refreshWorkflows(x.id); return; }
    bringBack(x);
    if (x.movedTo && getState().workflowId === x.movedTo) open(x.id);
    return;
  }
}

/**
 * Takes workflow `id` out of this window, its Undo in the notice. `moveOn` puts what comes next on screen. `hold`: it
 * starts itself, which it doesn't while Undo is offered.
 */
export function removeWorkflow({ id, name, hold, moveOn }: { id: string; name: string; hold: boolean; moveOn: () => void }): void {
  if (leaving.has(id)) return;
  watch();
  const x: Leaving = { id, computer: computerOnScreen() };
  leaving.set(id, x);
  if (hold) x.held = saveWorkflow(id, { enabled: false });
  takeOut(id, hold);
  moveOn();
  x.movedTo = getState().workflowId;
  const undo = () => {
    if (!x.toast) return;
    const toast = x.toast;
    x.toast = undefined;
    leaving.delete(id);
    dismissToast(toast);
    bringBack(x);
    open(id);
  };
  x.toast = pushToast({ title: t('workflows.deletedName', { name }), level: 'info', life: DELETE_UNDO_MS, from: NOWHERE, onClose: () => void send(x), actions: [{ label: t('workflows.undo'), primary: true, onClick: undo }] });
}

let watching = false;
function watch(): void {
  if (watching) return;
  watching = true;
  // a notice off screen with its page, or left behind on another computer, can't be answered any more
  useSaid.subscribe((s) => { for (const x of leaving.values()) if (x.toast && !s.list.some((y) => y.id === x.toast)) void send(x); });
  useStore.subscribe(() => { for (const x of leaving.values()) if (x.toast && x.computer !== computerOnScreen()) dismissToast(x.toast); });
  // deleted for good, by this window or somewhere else meanwhile: nothing is left to bring back
  onWorkflowGone((id) => {
    const x = leaving.get(id);
    if (!x) return;
    leaving.delete(id);
    if (x.toast) dismissToast(x.toast);
    dropWorkflowTab(id);
  });
}

if (typeof window !== 'undefined') {
  // before the window's own goodbyes, while the connection is still there
  window.addEventListener('pagehide', () => {
    for (const x of leaving.values()) if (x.toast) { const toast = x.toast; void send(x); dismissToast(toast); }
    try {
      if (leaving.size) localStorage.setItem(LEFT_KEY, JSON.stringify([...leaving.values()].map(({ id, computer }) => ({ id, computer }))));
    } catch { /* not kept */ }
  }, true);
  try {
    const left: unknown = JSON.parse(localStorage.getItem(LEFT_KEY) ?? '[]');
    localStorage.removeItem(LEFT_KEY);
    for (const y of Array.isArray(left) ? left as Partial<Leaving>[] : []) {
      if (typeof y?.id !== 'string' || typeof y.computer !== 'string') continue;
      const x: Leaving = { id: y.id, computer: y.computer, left: true };
      watch();
      leaving.set(x.id, x);
      takeOut(x.id);
      void send(x);
    }
  } catch { /* nothing kept */ }
}

/** for tests: nothing on its way out */
export function forgetDeletedWorkflows(): void { leaving.clear(); forgetTakenOut(); }
