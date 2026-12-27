// The web app's page before the app is in (web.html's `#start`, its own shape in grey blocks): it stays over the window,
// the same picture, until what opens is there, then fades off it. Nothing waits for it. What it needs to know the next
// time, before the app has loaded, is kept on this device: how far down the list each bot's row starts (web/scheme-v2.js
// reads it, with the list's width and fold, the tabs and the theme, which are kept where they belong).
import { IS_WEB } from '../lib/platform';

const KEY = 'appubot:start';
const start = (): HTMLElement | null => (IS_WEB && typeof document !== 'undefined' ? document.getElementById('start') : null);

/** the blocks are over the window (always false off the web) */
export const startShown = (): boolean => { const el = start(); return !!el && !el.hidden && !el.hasAttribute('data-in'); };

/** where the first blocks' slow fade is, so blocks drawn later in the app fade with them */
let beat: number | null = null;
export const startBeat = (): number => beat ?? 0;

/** What opens is there: the blocks fade off it. */
export function endStart(): void {
  const el = start();
  if (!el || !startShown()) return;
  const t = el.querySelector('.sk-on')?.getAnimations?.()[0]?.startTime;
  if (typeof t === 'number') beat = t;
  el.setAttribute('data-in', '');
  setTimeout(() => { el.hidden = true; }, 220);
  keepRows();
}

/** a shape of web.html's (`chat`), for the same blocks in the app */
export const startShape = (name: string): string => start()?.querySelector(`.sk-${name}`)?.innerHTML ?? '';

/** Keeps where the bots' rows start for the next visit, as the window is left: places only, no names. */
let keeping = false;
function keepRows(): void {
  if (keeping) return;
  keeping = true;
  const keep = () => {
    const nav = document.querySelector<HTMLElement>('[data-list="open"] nav');
    if (!nav?.offsetWidth) return;
    const top = nav.getBoundingClientRect().top - nav.scrollTop + 8;
    const rows = [...nav.querySelectorAll('[data-chat-row]')].filter((r) => r.querySelector('.ab-bot') && r.getBoundingClientRect().height < 80);
    try { localStorage.setItem(KEY, JSON.stringify({ rows: rows.slice(0, 12).map((r) => Math.round(r.getBoundingClientRect().top - top)) })); } catch { /* storage off: the plain rows */ }
  };
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); });
}
