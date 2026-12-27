/**
 * The web app in a window as narrow as a phone's (720px and under): it shows the bots' list or the open chat, each at the
 * full width, never side by side (MainLayout, components/layout/narrow.css). The store's `narrow` says whether the window
 * is, and `html[data-narrow]` says it to the styles. The desktop window is never this narrow.
 */
import { IS_WEB } from './platform';
import { getState, setState } from './store';

export const NARROW_PX = 720;
/** a visible area this much shorter than the window's: the on-screen keyboard is up */
const KEYBOARD_PX = 120;

const on = (): boolean => IS_WEB || import.meta.env.VITE_APPUBOT_MOCK === '1';

/**
 * Follows the window's width, and the part of it left in sight: an on-screen keyboard covers a page's foot rather than
 * shrinking it, so the app is made as tall as what shows above it (`--app-h`), and the message box stays there.
 */
export function watchNarrow(): () => void {
  if (!on()) return () => undefined;
  const root = document.documentElement;
  const width = () => {
    const narrow = window.innerWidth <= NARROW_PX;
    if (narrow !== getState().narrow) setState({ narrow });
    root.toggleAttribute('data-narrow', narrow);
  };
  const vv = window.visualViewport;
  const height = () => {
    // zoomed in with two fingers, what shows is a part of the page: its height stays
    if (!vv || vv.scale > 1.01) return;
    const typing = window.innerHeight - vv.height > KEYBOARD_PX;
    root.toggleAttribute('data-keyboard', typing);
    if (typing) root.style.setProperty('--app-h', `${Math.round(vv.height)}px`); else root.style.removeProperty('--app-h');
    // the browser slides the page up to reach the field; at this height it is in sight already
    if (typing && (vv.offsetTop || window.scrollY)) window.scrollTo(0, 0);
  };
  // no pointer to bring a message's buttons out: a tap on it shows them, a tap elsewhere puts them away
  const tap = (e: MouseEvent) => {
    if (!getState().narrow || !(e.target instanceof Element) || e.target.closest('button, a, input, textarea, [role="menu"]')) return;
    const msg = e.target.closest('.group\\/msg');
    const was = msg?.hasAttribute('data-tapped');
    for (const el of document.querySelectorAll('[data-tapped]')) el.removeAttribute('data-tapped');
    if (msg && !was) msg.setAttribute('data-tapped', '');
  };
  width();
  height();
  document.addEventListener('click', tap);
  window.addEventListener('resize', width);
  vv?.addEventListener('resize', height);
  vv?.addEventListener('scroll', height);
  return () => {
    document.removeEventListener('click', tap);
    window.removeEventListener('resize', width);
    vv?.removeEventListener('resize', height);
    vv?.removeEventListener('scroll', height);
  };
}
