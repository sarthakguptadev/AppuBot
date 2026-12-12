// macOS's traffic lights over the top bar (main's electron/window.ts `windowButtonsAt`). They sit in screen points and
// the page in its own zoomed pixels, so the page keeps its zoom in `--ab-zoom` (page.css turns the lights' room into
// its own pixels from it) and asks main to put them back on the bar's centre line whenever the zoom changes (a zoom
// changes the page's size, so it comes with a resize). In full screen they are hidden: `data-fullscreen` on the root.
import { native } from './native';
import { IS_WEB, PLATFORM } from './platform';

export function watchWindowChrome(): () => void {
  if (PLATFORM !== 'darwin' || IS_WEB) return () => undefined;
  const root = document.documentElement;
  const api = native();
  let zoom = 0;
  const check = (): void => {
    const z = api.zoom.get();
    if (z === zoom) return;
    zoom = z;
    root.style.setProperty('--ab-zoom', String(z));
    api.windowChrome.place();
  };
  const off = api.windowChrome.onFullScreen((full) => {
    if (full) root.dataset.fullscreen = '';
    else delete root.dataset.fullscreen;
  });
  check();
  window.addEventListener('resize', check);
  return () => { off(); window.removeEventListener('resize', check); };
}
