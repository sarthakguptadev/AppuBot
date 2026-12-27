// The web app's page before the app is in (web.html's `#start`): AppuBot's logo alive in the middle of one flat colour.
// Nothing waits for it. The moment what opens is there, the colour fades off it, clicks and keys go to the app, and the
// logo goes to its place over the rail (TabRow.tsx), from whatever it was doing; where the window has no such place (a
// phone's), it goes where it stands.
import { IS_WEB } from '../lib/platform';

/** the way to its place, then a blink as it lands */
const TRAVEL_MS = 400;
const LAND_MS = 240;
const LEAVE_MS = 260;
/** off at once, but no steeper than the eye can follow across a window */
const TRAVEL = 'cubic-bezier(0.4, 0.4, 0.1, 1)';
const SETTLE = 'cubic-bezier(0.23, 1, 0.32, 1)';

const start = (): HTMLElement | null => (IS_WEB && typeof document !== 'undefined' ? document.getElementById('start') : null);

/** the logo has the whole window (always false off the web) */
export const startShown = (): boolean => { const el = start(); return !!el && !el.hidden && !el.hasAttribute('data-in'); };

/** the logo as the page has it, for a load after the app was in ('' off the web) */
export const startLogo = (): string => start()?.querySelector('.appu')?.innerHTML ?? '';

/** From where it is now, through `steps`, to its plain shape; the last of `ms` is for the landing. */
function settle(el: Element | null | undefined, ms: number, ...steps: Keyframe[]): Animation | undefined {
  if (!el) return undefined;
  const { transform, opacity } = getComputedStyle(el);
  return el.animate([{ transform, opacity }, ...steps, { transform: 'none', opacity: 1 }], { duration: ms, easing: steps.length ? 'linear' : SETTLE, fill: 'forwards' });
}

/** Off to `home`, the logo in the app: the eyes look there first, the body leans after them, both are plain as it lands. */
function travel(logo: HTMLElement, home: DOMRect): Promise<unknown> {
  const from = logo.getBoundingClientRect();
  const x = home.left + home.width / 2 - from.left - from.width / 2;
  const y = home.top + home.height / 2 - from.top - from.height / 2;
  const all = TRAVEL_MS + LAND_MS;
  const at = (ms: number) => ms / all;
  logo.animate([{ transform: 'translate(0px, 0px) scale(1)' }, { transform: `translate(${x}px, ${y}px) scale(${home.width / from.width})` }], { duration: TRAVEL_MS, easing: TRAVEL, fill: 'forwards' });
  settle(logo.querySelector('.appu-in'), LEAVE_MS);
  settle(logo.querySelector('.appu-breath'), LEAVE_MS);
  settle(logo.querySelector('.appu-look'), all, { transform: 'translate(-9%, -7%)', offset: at(90), easing: SETTLE }, { transform: 'none', offset: at(TRAVEL_MS) });
  settle(logo.querySelector('.appu-body'), all,
    { transform: 'rotate(-9deg) scale(1.02, 0.98)', offset: at(120), easing: SETTLE }, { transform: 'none', offset: at(TRAVEL_MS - 40) },
    { transform: 'scale(1.06, 0.93)', offset: at(TRAVEL_MS + 50), easing: SETTLE });
  const lids = [...logo.querySelectorAll('.appu-eye')].map((eye) => settle(eye, all,
    { transform: 'none', offset: at(110) }, { transform: 'none', offset: at(TRAVEL_MS) }, { transform: 'scaleY(0.1)', offset: at(TRAVEL_MS + 70) }, { transform: 'none', offset: at(TRAVEL_MS + 190) }));
  return Promise.all(lids.map((a) => a?.finished));
}

/** What opens is there: the logo leaves it. */
export function endStart(): void {
  const el = start();
  if (!el || !startShown()) return;
  const logo = el.querySelector<HTMLElement>('.appu');
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const home = still || !logo?.animate ? undefined : document.querySelector('.tab-row-logo > *')?.getBoundingClientRect();
  const wait = (ms: number) => new Promise((done) => { setTimeout(done, ms); });
  const gone = () => { el.hidden = true; };
  // it says nothing more: the app speaks for itself
  el.removeAttribute('role');
  el.removeAttribute('aria-label');
  el.toggleAttribute('data-home', !!home?.width);
  el.setAttribute('data-in', '');
  if (logo && home?.width) void Promise.race([travel(logo, home), wait(3000)]).then(gone, gone);
  else void wait(LEAVE_MS).then(gone);
}
