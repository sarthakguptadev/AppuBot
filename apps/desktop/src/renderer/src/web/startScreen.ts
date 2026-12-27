// The web app's page before the app is in (web.html's `#start`, its own shape in grey blocks): it stays over the window,
// the same picture, until what opens is there, then fades off it: the frame and the bots first, the page once it has been
// read. Nothing waits for it. What it needs to know the next time, before the app has loaded, is kept on this device as
// places and sizes, never a name (web/scheme-v4.js reads it, with the list's width and fold, the tabs and the theme, which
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
  if (!page || read.has(page) || last !== page || !el.querySelector(`.sk-${page}`)?.checkVisibility?.()) { leave(el); return; }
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

type Box = [x: number, y: number, w: number, h: number, round: number];
/** a page's cards, tiles, days or steps */
const THINGS = '.dash-card, [data-image-gallery] .group\\/tile > button, .plan-day, .wf-node[data-node]';
/** laid over an empty board, whose own step is behind them */
const STARTS = '.wf-start-card';

/** What stands on the page on screen, from its corner; of one with nothing on it yet (EmptyPage.tsx), its drawing's three cards, its two lines and its button. */
function ownBoxes(): { page: string; w: number; h: number; empty: boolean; boxes: Box[] } | null {
  const card = document.querySelector<HTMLElement>('.content-card');
  const panel = [...(card?.querySelectorAll('.page-panel') ?? [])].find((x) => x.checkVisibility?.());
  if (!card || !panel) return null;
  const at = panel.getBoundingClientRect();
  const from = (r: { left: number; top: number; width: number; height: number }, round: number): Box => [r.left - at.left, r.top - at.top, r.width, r.height, round].map(Math.round) as Box;
  const round = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  const drawn = panel.querySelector('.empty-page');
  const art = drawn?.querySelector('.empty-art')?.getBoundingClientRect();
  let boxes: Box[];
  if (drawn && art) {
    const none = { left: at.left, top: at.top, width: 0, height: 0 };
    const inked = (el: Element) => { const range = document.createRange(); range.selectNodeContents(el); return range.getBoundingClientRect(); };
    boxes = ['left', 'right', 'middle'].map((side) => drawn.querySelector<HTMLElement>(`.empty-card[data-at="${side}"]`)).map((c) => (c ? from({ left: art.left + c.offsetLeft, top: art.top + c.offsetTop, width: c.offsetWidth, height: c.offsetHeight }, round(c)) : from(none, 0)));
    boxes.push(...['.empty-title', '.empty-line', 'button'].map((s) => drawn.querySelector(s)).map((el) => (el ? from(el.tagName === 'BUTTON' ? el.getBoundingClientRect() : inked(el), 99) : from(none, 0))));
  } else {
    const things = [...panel.querySelectorAll(panel.querySelector(STARTS) ? STARTS : THINGS)].filter((x) => x.checkVisibility?.());
    // scrolled down, the page's top isn't what is on screen: what was kept last holds
    for (let up = things[0]?.parentElement; up && up !== panel; up = up.parentElement) if (up.scrollTop > 0) return null;
    boxes = things.map((x) => ({ r: x.getBoundingClientRect(), x })).filter(({ r }) => r.bottom > at.top && r.top < at.bottom && r.right > at.left && r.left < at.right).slice(0, 42).map(({ r, x }) => from(r, round(x)));
  }
  return { page: card.dataset.page ?? '', w: Math.round(at.width), h: Math.round(at.height), empty: !!(drawn && art), boxes };
}

let keeping = false;
/** Keeps, as the window is left, where the bots stand in the list and what stands on the page. */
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
    const own = document.documentElement.hasAttribute('data-narrow') ? null : ownBoxes();
    if (own) shape.own = own.boxes.length ? own : undefined;
    try { localStorage.setItem(KEY, JSON.stringify({ ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as object), ...shape })); } catch { /* storage off or spoilt: the plain shape */ }
  };
  window.addEventListener('pagehide', keep);
  document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); });
}
