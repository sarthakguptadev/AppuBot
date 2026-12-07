/**
 * The bots open as tabs in the chat's top bar (2026-12-05, like a browser's): opening a bot (the sidebar, the
 * palette, a notification) adds its tab and keeps the others; × closes one (the last one stays). Kept on this device
 * across launches; tabs of bots that aren't here (another computer's, deleted ones) are left out.
 */
import { create } from 'zustand';
import { ui } from '../../lib/store';

const KEY = 'appubot.botTabs';
/** at most this many tabs: opening another closes the oldest, the first of the list (2026-12-07: "max 3 bots") */
const MAX = 3;

function load(): string[] {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(-MAX) : []; } catch { return []; }
}
function save(ids: string[]): void { try { localStorage.setItem(KEY, JSON.stringify(ids)); } catch { /* kept for this run */ } }

export const useBotTabs = create<{ ids: string[] }>()(() => ({ ids: typeof localStorage === 'undefined' ? [] : load() }));

const put = (ids: string[]) => { save(ids); useBotTabs.setState({ ids }); };

export const botTabs = {
  /** the bot on screen has a tab (added after the others; the oldest goes past MAX) */
  ensure(id: string): void {
    const { ids } = useBotTabs.getState();
    if (!ids.includes(id)) put([...ids, id].slice(-MAX));
  },
  /** closes a tab; closing the one on screen shows its neighbour */
  close(id: string, onScreen: string | null, present: readonly string[]): void {
    const ids = useBotTabs.getState().ids.filter((x) => present.includes(x));
    if (ids.length <= 1) return;
    const at = ids.indexOf(id);
    const next = ids.filter((x) => x !== id);
    put(next);
    if (id === onScreen) ui.selectBot(next[Math.min(at, next.length - 1)] ?? null);
  },
};
