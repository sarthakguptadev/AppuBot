// The web app's page before the app is in (web.html's `#start`, its own shape in grey blocks): it stays over the window,
// the same picture, until what opens is there, then fades off it: the frame and the bots first, the page once it has been
// read. Nothing waits for it. What it needs to know the next time, before the app has loaded, is kept on this device as
// places and sizes, never a name (web/scheme-v3.js reads it, with the list's width and fold, the tabs and the theme, which
// are kept where they belong).
import { IS_WEB } from '../lib/platform';

const KEY = 'appubot:start';
/** the page's own blocks never stay longer than this once the app is in */
const REST_MS = 10_000;
/** what opens may still turn from a chat to the page of the tab on screen last */
const TURN_MS = 120;
let turning: ReturnType<typeof setTimeout> | undefined;
const start = (): HTMLElement | null => (IS_WEB && typeof document !== 'undefined' ? document.getElementById('start') : null);

/** the blocks are over the whole window (always false off the web) */
export const startShown = (): boolean => { const el = start(); return !!el && !el.hidden && !el.hasAttribute('data-in') && !el.hasAttribute('data-rest'); };

/** where the first blocks' slow fade is, so blocks drawn later in the app fade with them */
let beat = 0;
export const startBeat = (): number => beat;

/** the page whose blocks are still up while it is read, and the ones read already */
let resting: string | null = null;
const read = new Set<string>();

function leave(el: HTMLElement): void {
  if (el.hidden || el.hasAttribute('data-in')) return;
  resting = null;
  el.setAttribute('data-in', '');
  setTimeout(() => { el.hidden = true; }, 220);
}

/** What opens is there, on `page` (none: a chat): the blocks fade off it, a page's own once it has been read. */
export function endStart(page?: string | null): void {
  const el = start();
  if (!el) return;
  if (!startShown()) { if (resting && resting !== page) leave(el); return; }
  const t = el.querySelector('.sk-on')?.getAnimations?.()[0]?.startTime;
  if (typeof t === 'number') beat = t;
  keepShape();
  clearTimeout(turning);
  const last = document.documentElement.dataset.startPage;
  // its tab on screen last comes a moment after the bots do (chatTabState.ts), over the chat it opened on
  if (!page && last) { turning = setTimeout(() => leave(el), TURN_MS); return; }
  if (!page || read.has(page) || last !== page || ![...el.querySelectorAll(`.sk-${page}, .sk-empty`)].some((s) => s.checkVisibility?.())) { leave(el); return; }
  resting = page;
  el.setAttribute('data-rest', '');
  setTimeout(() => { if (resting === page) leave(el); }, REST_MS);
}

/** A page has what it shows first. */
export function startPageRead(page: string): void {
  read.add(page);
  const el = start();
  if (el && resting === page) leave(el);
}

/** a shape of web.html's, for the same blocks in the app */
export const startShape = (name: string): string => start()?.querySelector(`.sk-${name}`)?.innerHTML ?? '';

/** the drawing's three cards, the two lines and the button of a page with nothing on it yet (EmptyPage.tsx), from the page's middle */
function emptyBoxes(): number[][] | null {
  const page = [...document.querySelectorAll<HTMLElement>('.empty-page')].find((x) => x.checkVisibility?.());
  const panel = page?.closest('.page-panel')?.getBoundingClientRect();
  const art = page?.querySelector('.empty-art')?.getBoundingClientRect();
  if (!page || !panel || !art) return null;
  const cards = ['left', 'right', 'middle'].map((at) => page.querySelector<HTMLElement>(`.empty-card[data-at="${at}"]`)).map((c) => (c ? [art.left + c.offsetLeft, art.top + c.offsetTop, c.offsetWidth, c.offsetHeight] : [0, 0, 0, 0]));
  const inked = (el: Element) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
  const words = ['.empty-title', '.empty-line', 'button'].map((s) => page.querySelector(s)).map((el) => (el?.tagName === 'BUTTON' ? el.getBoundingClientRect() : el && inked(el))).map((r) => (r ? [r.left, r.top, r.width, r.height] : [0, 0, 0, 0]));
  return [...cards, ...words].map(([x, y, w, h]) => [x! - panel.left - panel.width / 2, y! - panel.top - panel.height / 2, w!, h!].map(Math.round));
}

let keeping = false;
/** Keeps, as the window is left, where the bots stand in the list, the Dashboard's cards' sizes and what a page with nothing on it yet has in its middle. */
function keepShape(): void {
  if (keeping) return;
  keeping = true;
  const keep = () => {
    const shape: Record<string, unknown> = {};
    const nav = document.querySelector<HTMLElement>('[data-list="open"] nav');
    if (nav?.offsetWidth) {
      const box = nav.getBoundingClientRect();
      const top = box.top - nav.scrollTop;
      const at = [...nav.querySelectorAll('[data-chat-row]')].map((el) => ({ box: el.getBoundingClientRect(), face: el.querySelector('.ab-bot')?.getBoundingClientRect() }));
      shape.rows = at.filter((x) => x.box.height < 80).slice(0, 12).map((x) => Math.round(x.box.top - top - 8));
      shape.pins = at.filter((x) => x.box.height >= 80 && x.face).slice(0, 6).map(({ face }) => [Math.round(face!.left + face!.width / 2 - 28 - box.left - 8), Math.round(face!.top + face!.height / 2 - 28 - top)]);
      shape.tools = document.querySelectorAll('.sidebar-top button').length;
    }
    const board = document.querySelector<HTMLElement>('.dash-box');
    if (board?.offsetWidth && !document.documentElement.hasAttribute('data-narrow')) {
      const cards = [...board.querySelectorAll<HTMLElement>('[data-slot]')].filter((c) => c.querySelector('.dash-card'));
      const grid = cards[0]?.parentElement?.getBoundingClientRect();
      const cell = grid ? (grid.width + 8) / 4 : 1;
      shape.cards = cards.slice(0, 12).map((c) => { const r = c.getBoundingClientRect(); return [Math.round((r.width + 8) / cell), Math.round((r.height + 8) / 144)]; });
      if (grid) shape.bar = Math.round(board.getBoundingClientRect().right - grid.right);
    }
    shape.empty = emptyBoxes();
    try { localStorage.setItem(KEY, JSON.stringify({ ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object), ...shape })); } catch { /* storage off or spoilt: the plain shape */ }
  };
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); });
}
