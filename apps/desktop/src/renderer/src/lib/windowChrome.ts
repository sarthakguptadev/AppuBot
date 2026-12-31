// macOS's traffic lights over the row of tabs (main's electron/window.ts `windowButtonsAt`). They sit in screen points and
// the page in its own zoomed pixels, so the page keeps its zoom in `--ab-zoom` (page.css turns the lights' room into
// its own pixels from it) and asks main to put them back on the bar's centre line whenever the zoom changes (a zoom
// changes the page's size, so it comes with a resize). In full screen they are hidden: `data-fullscreen` on the root.
import { native } from './native';
import { IS_WEB, PLATFORM } from './platform';

export function watchWindowChrome(): () => void {
  if (IS_WEB) return () => undefined;
  if (PLATFORM !== 'darwin') return watchButtonTint();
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

/** The opaque colour the page shows at an element: the backgrounds under it, painted bottom up. */
function colourAt(hit: Element, paint: CanvasRenderingContext2D): string | null {
  const layers: string[] = [];
  for (let el: Element | null = hit; el; el = el.parentElement) {
    const c = getComputedStyle(el).backgroundColor;
    if (!c || c === 'transparent' || c === 'rgba(0, 0, 0, 0)') continue;
    layers.push(c);
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = c;
    paint.fillRect(0, 0, 1, 1);
    if (paint.getImageData(0, 0, 1, 1).data[3] === 255) break;
  }
  if (!layers.length) return null;
  paint.clearRect(0, 0, 1, 1);
  for (const c of layers.reverse()) { paint.fillStyle = c; paint.fillRect(0, 0, 1, 1); }
  const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
  return '#' + [r, g, b].map((v) => v!.toString(16).padStart(2, '0')).join('');
}

/**
 * Windows and Linux: the system draws the window buttons over the page's top corner, on a colour of their own. The
 * page tells main the colour of the strip under them (the row of tabs, or the Dashboard window's top bar)
 * whenever the page, its theme or a dialog over it changes.
 */
function watchButtonTint(): () => void {
  const api = native();
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (!paint) return () => undefined;
  let sent = '';
  let frame = 0;
  const check = (): void => {
    frame = 0;
    const bar = (navigator as Navigator & { windowControlsOverlay?: { visible: boolean; getTitlebarAreaRect(): DOMRect } }).windowControlsOverlay;
    const area = bar?.visible ? bar.getTitlebarAreaRect() : null;
    const x = area && area.x > innerWidth - area.right ? area.x / 2 : innerWidth - 4;
    const hit = document.elementFromPoint(x, 4);
    const color = hit && colourAt(hit, paint);
    if (!color) return;
    // that strip can be shorter than the buttons' own height: they stay inside it, off the page under it
    const strip = hit.closest('.tab-row, .page-top');
    const height = strip ? Math.round(strip.getBoundingClientRect().bottom * api.zoom.get()) : 0;
    if (color + height === sent) return;
    sent = color + height;
    api.windowChrome.tint(color, height);
  };
  const soon = (): void => { if (!frame) frame = requestAnimationFrame(check); };
  const seen = new MutationObserver(soon);
  seen.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'data-state', 'open', 'data-in', 'hidden'] });
  addEventListener('resize', soon);
  // main puts the theme's own colour back when the system theme changes: say it again after
  const off = api.onNativeTheme(() => { sent = ''; soon(); });
  soon();
  return () => { seen.disconnect(); off(); removeEventListener('resize', soon); cancelAnimationFrame(frame); };
}
