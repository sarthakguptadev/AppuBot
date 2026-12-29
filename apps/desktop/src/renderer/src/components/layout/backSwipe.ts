/**
 * The browser's own Back (its button, a swipe from the edge) in the web app on a phone: it closes what is in front (a
 * dialog or a computer's screen, what a Settings page opened, the page, Settings, the side panel, then the chat or page) down to the list, instead of leaving AppuBot. The
 * browser's history holds one step for each thing in front; closing one in the app takes its step back out.
 */
import { IS_WEB } from '../../lib/platform';
import { openDialogs, watchDialogs } from '../ui';
import { getState, setState, ui, useStore, type AppState } from '../../lib/store';

type Front = Pick<AppState, 'narrow' | 'chatOpen' | 'mainPage' | 'rightOpen' | 'settingsSection' | 'settingsList' | 'settingsInner'>;

/** How many things are in front of the list, `dialogs` of them dialogs. */
export function stepsIn(s: Front, dialogs = 0): number {
  if (!s.narrow) return 0;
  return dialogs + +(s.chatOpen || s.mainPage !== null) + +(s.chatOpen && !s.mainPage && s.rightOpen) + (s.settingsSection === null ? 0 : s.settingsList ? 1 : s.settingsInner ? 3 : 2);
}

function stepBack(): void {
  const s = getState();
  if (s.settingsSection !== null) { if (s.settingsList) ui.closeSettings(); else if (s.settingsInner) s.settingsInner(); else ui.listSettings(); }
  else if (s.chatOpen && !s.mainPage && s.rightOpen) setState({ rightOpen: false });
  else ui.showList();
}

const KEY = 'abSteps';

export function watchBackSwipe(): () => void {
  if (!IS_WEB) return () => undefined;
  const kept = (): number => Number((history.state as Record<string, unknown> | null)?.[KEY]) || 0;
  let at = kept();
  /** a step back of our own on its way: the browser says so when it lands */
  let leaving = false;
  let due: ReturnType<typeof setTimeout> | undefined;
  const steps = () => stepsIn(getState(), openDialogs().length);
  const sync = () => {
    due = undefined;
    if (leaving) return;
    const want = steps();
    if (want < at) { leaving = true; history.go(want - at); return; }
    while (at < want) { at += 1; history.pushState({ ...(history.state as object | null), [KEY]: at }, ''); }
  };
  // once what opened or closed is on the page: a dialog leaves the count as it goes
  const settle = () => { if (due === undefined && !leaving && steps() !== at) due = setTimeout(sync, 30); };
  const onPop = () => {
    at = kept();
    if (leaving) leaving = false;
    else {
      const dialogs = openDialogs();
      for (let n = stepsIn(getState(), dialogs.length); n > at; n -= 1) { const close = dialogs.pop(); if (close) close(); else stepBack(); }
    }
    clearTimeout(due);
    due = setTimeout(sync, 30);
  };
  sync();
  const off = useStore.subscribe(settle);
  const offDialogs = watchDialogs(settle);
  window.addEventListener('popstate', onPop);
  return () => { off(); offDialogs(); clearTimeout(due); window.removeEventListener('popstate', onPop); };
}
