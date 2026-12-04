/**
 * The dock (Settings › General › On your screen): a strip of bots on the left or right edge of the main screen, each
 * showing whether it is working or needs you; a click opens a small chat with it beside the strip (renderer
 * `features/floating/DockApp.tsx›). It comes up without taking the keyboard; a click in its chat does.
 */
import { screen, type BrowserWindow } from 'electron';
import { t } from '../core/i18n';
import { anchored, createFloatingWindow } from './floating';

/** the room the page may grow into: the strip and a chat beside it */
const MAX_WIDTH = 480;
/** the gap between the screen's edge and the strip */
const EDGE_GAP = 8;

let win: BrowserWindow | null = null;
let side: 'left' | 'right' | null = null;

const live = (): BrowserWindow | null => (win && !win.isDestroyed() ? win : null);

function edgeMiddle(s: 'left' | 'right'): { x: number; y: number } {
  const { workArea } = screen.getPrimaryDisplay();
  return { x: s === 'right' ? workArea.x + workArea.width - EDGE_GAP : workArea.x + EDGE_GAP, y: workArea.y + workArea.height / 2 };
}

function open(s: 'left' | 'right'): void {
  const { workArea } = screen.getPrimaryDisplay();
  side = s;
  const w = createFloatingWindow({
    view: 'dock',
    query: { side: s },
    title: t('main.dock.title'),
    bounds: anchored(s, edgeMiddle(s), 72, 240),
    anchor: s,
    max: { width: MAX_WIDTH, height: Math.max(240, workArea.height - EDGE_GAP * 2) },
    focusable: true,
    onClosed: () => { win = null; side = null; },
  });
  win = w;
  // the page shows it once there are bots to show (`appubot:floatShow`)
  const moved = (): void => {
    const cur = live();
    if (!cur || !side) return;
    const b = cur.getBounds();
    cur.setBounds(anchored(side, edgeMiddle(side), b.width, b.height));
  };
  screen.on('display-metrics-changed', moved);
  screen.on('display-removed', moved);
  w.once('closed', () => { screen.off('display-metrics-changed', moved); screen.off('display-removed', moved); });
}

export function applyDock(on: boolean, s: 'left' | 'right'): void {
  const w = live();
  if (!on) { w?.destroy(); return; }
  if (w && side === s) return;
  // the other edge: a new window there (its page lays the strip out for that side)
  w?.destroy();
  open(s);
}
