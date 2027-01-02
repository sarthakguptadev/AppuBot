// The page before the app is in (`#start`: web.html's own, and in the desktop window the same one, scripts/startMark.mjs): AppuBot's logo alive in the middle of one flat colour.
// The app loads and draws behind it at full speed. Once what opens is there with its messages, and the logo has played one
// whole beat, the colour fades off the app and the logo glides to its place over the rail (TabRow.tsx); where the window has
// no such place (a phone's), it goes where it stands. A key or a click sends it off at once, and what was typed goes to the
// chat. A tab nobody sees, and whoever asked for less motion, get the app as soon as it's there.

/** the beat: it arrives, blinks, looks to a side and back (web.html's moves up to here), from its own first paint */
export const BEAT_MS = 1500;
/** one round of its moves, and where in it all of them are at rest */
export const ROUND_MS = 20_000;
export const RESTS = [[1500, 2100], [4050, 4300], [5650, 6400], [7600, 8000], [9350, 9900], [11_050, 11_400], [16_500, 17_200], [18_450, 20_000]] as const;
/** a rest this near is waited for */
const NEAR_MS = 300;
/** with the app there, its messages or its page's content are waited for this long */
const CONTENT_MS = 2500;
/** the way to its place, then a blink as it lands */
const TRAVEL_MS = 580;
const LAND_MS = 240;
const LEAVE_MS = 260;
const TRAVEL = 'cubic-bezier(0.45, 0.1, 0.25, 1)';
const SETTLE = 'cubic-bezier(0.23, 1, 0.32, 1)';

const start = (): HTMLElement | null => (typeof document === 'undefined' ? null : document.getElementById('start'));

/** the logo has the whole window (never in the small windows, which have none) */
export const startShown = (): boolean => { const el = start(); return !!el && !el.hidden && !el.hasAttribute('data-in'); };

/** the logo as the page has it, for a load after the app was in ('' where there is none) */
export const startLogo = (): string => start()?.querySelector('.appu')?.innerHTML ?? '';

/** From where it is now, through `steps`, to its plain shape. */
function settle(el: Element | null | undefined, ms: number, ...steps: Keyframe[]): Animation | undefined {
  if (!el) return undefined;
  const { transform, opacity } = getComputedStyle(el);
  return el.animate([{ transform, opacity }, ...steps, { transform: 'none', opacity: 1 }], { duration: ms, easing: steps.length ? 'linear' : SETTLE, fill: 'forwards' });
}

/** Off to `home`, the logo in the app. */
function travel(logo: HTMLElement, home: DOMRect): Promise<unknown> {
  const from = logo.getBoundingClientRect();
  const x = home.left + home.width / 2 - from.left - from.width / 2;
  const y = home.top + home.height / 2 - from.top - from.height / 2;
  logo.animate([{ transform: 'translate(0px, 0px) scale(1)' }, { transform: `translate(${x}px, ${y}px) scale(${home.width / from.width})` }], { duration: TRAVEL_MS, easing: TRAVEL, fill: 'forwards' });
  return flightMoves(logo);
}

/** On the way there: the eyes look first, the body leans after them, both are plain as it lands (the welcome's Appu goes the same way, features/onboarding/FirstRun.tsx). */
export function flightMoves(logo: HTMLElement): Promise<unknown> {
  if (!logo.animate) return Promise.resolve();
  const all = TRAVEL_MS + LAND_MS;
  const at = (ms: number) => ms / all;
  settle(logo.querySelector('.appu-in'), LEAVE_MS);
  settle(logo.querySelector('.appu-breath'), LEAVE_MS);
  settle(logo.querySelector('.appu-look'), all, { transform: 'translate(-10%, -8%)', offset: at(120) }, { transform: 'translate(-9%, -7%)', offset: at(260), easing: SETTLE }, { transform: 'none', offset: at(TRAVEL_MS) });
  settle(logo.querySelector('.appu-body'), all,
    { transform: 'rotate(-9deg) scale(1.02, 0.98)', offset: at(220), easing: SETTLE }, { transform: 'none', offset: at(TRAVEL_MS - 40) },
    { transform: 'scale(1.06, 0.93)', offset: at(TRAVEL_MS + 50), easing: SETTLE });
  const lids = [...logo.querySelectorAll('.appu-eye')].map((eye) => settle(eye, all,
    { transform: 'none', offset: at(110) }, { transform: 'none', offset: at(TRAVEL_MS) }, { transform: 'scaleY(0.14)', offset: at(TRAVEL_MS + 70) }, { transform: 'none', offset: at(TRAVEL_MS + 190) }));
  return Promise.all(lids.map((a) => a?.finished));
}

const still = (): boolean => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

let whenLeft: (() => void)[] = [];
/** Runs `fn` as the logo leaves (at once where it isn't up), until undone. */
export function whenStarted(fn: () => void): () => void {
  if (!startShown()) { fn(); return () => undefined; }
  whenLeft.push(fn);
  return () => { whenLeft = whenLeft.filter((f) => f !== fn); };
}

function leave(el: HTMLElement): void {
  if (!startShown()) return;
  clearTimeout(due);
  const told = whenLeft;
  whenLeft = [];
  for (const fn of told) fn();
  const logo = el.querySelector<HTMLElement>('.appu');
  const home = document.hidden || still() || !logo?.animate ? undefined : document.querySelector('.tab-row-logo > *')?.getBoundingClientRect();
  const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });
  const gone = () => { el.hidden = true; };
  el.toggleAttribute('data-home', !!home?.width);
  el.setAttribute('data-in', '');
  if (typed) put(PUT_TRIES);
  if (document.hidden) gone();
  else if (logo && home?.width) void Promise.race([travel(logo, home), wait(3000)]).then(gone, gone);
  else void wait(LEAVE_MS).then(gone);
}

/** How long until the logo may go: its beat is whole, then at rest if a rest is near. */
export function untilRest(played: number): number {
  if (played < BEAT_MS) return BEAT_MS - played;
  const at = played % ROUND_MS;
  if (RESTS.some(([from, to]) => at >= from && at <= to)) return 0;
  const next = RESTS.find(([from]) => from > at);
  return next && next[0] - at <= NEAR_MS ? next[0] - at : 0;
}

/** How long until its next rest begins, the one it may be in now aside: a whole move of its later. */
export function nextRest(played: number): number {
  const at = played % ROUND_MS;
  return (RESTS.find(([from]) => from > at)?.[0] ?? RESTS[0][0] + ROUND_MS) - at;
}

/** the pages that say when they have what they show first (`startPageRead`) */
const PAGES = new Set(['dashboard', 'library', 'planning', 'workflows', 'marketplace']);
const read = new Set<string>();
let open: { page?: string | null; chat: boolean; since: number } | null = null;
let hurried = false;
let due: ReturnType<typeof setTimeout> | undefined;

function look(): void {
  const el = start();
  if (!el || !open || !startShown()) return;
  clearTimeout(due);
  const content = open.page ? !PAGES.has(open.page) || read.has(open.page) : open.chat;
  const over = CONTENT_MS - (Date.now() - open.since);
  if (hurried || document.hidden || still()) { leave(el); return; }
  if (!content && over > 0) { due = setTimeout(look, over); return; }
  // the moves' own clock, which starts as they are first painted
  const played = el.querySelector('.appu-body')?.getAnimations?.()[0]?.currentTime;
  const ms = untilRest(typeof played === 'number' ? played : 0);
  if (ms > 0) due = setTimeout(() => leave(el), ms); else leave(el);
}

/** What opens is drawn, on `page` (none: a chat, whose messages are in with `chat`): the logo leaves it when both are done. */
export function endStart(page?: string | null, chat = true): void {
  const el = start();
  if (!el || !startShown()) return;
  // it says nothing more: the app speaks for itself
  el.removeAttribute('role');
  el.removeAttribute('aria-label');
  open = { page, chat, since: open?.since ?? Date.now() };
  look();
}

/** A page has what it shows first. */
export function startPageRead(page: string): void {
  read.add(page);
  look();
}

/** words typed before there was a chat to type them in */
let typed = '';
const PUT_TRIES = 40;
const composer = (): HTMLTextAreaElement | undefined => [...document.querySelectorAll<HTMLTextAreaElement>('textarea[data-composer]')].filter((t) => !t.disabled && t.offsetParent !== null).at(-1);
/** the words go into the chat once it can take them (it sets its own draft first) */
function put(tries: number): void {
  setTimeout(() => {
    const box = composer();
    if (box) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); document.execCommand('insertText', false, typed); }
    if (box || !tries) { typed = ''; window.removeEventListener('keydown', onKey, true); } else put(tries - 1);
  }, 50);
}

function onKey(e: KeyboardEvent): void {
  if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return;
  const free = !document.activeElement || document.activeElement === document.body;
  if ((typed || (startShown() && free)) && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const box = typed ? undefined : composer();
    if (box) box.focus(); else { typed += e.key; e.preventDefault(); e.stopPropagation(); }
  }
  if (startShown()) hurry(); else if (!typed) window.removeEventListener('keydown', onKey, true);
}
function hurry(): void { hurried = true; look(); }

const first = start();
if (first && !first.hidden) {
  window.addEventListener('keydown', onKey, true);
  // the click itself: the press before it must not land on what the logo uncovers, nor take the keys from the chat
  first.addEventListener('mousedown', (e) => e.preventDefault());
  first.addEventListener('click', hurry);
  document.addEventListener('visibilitychange', look);
}
