/**
 * The bots at the top of the screen (Settings › General › On your screen), drawn by the renderer's
 * `features/floating/GlanceApp.tsx`: one window at the top centre of every screen (or only the main one, as the
 * setting says), added and removed as screens come and go. On a MacBook's built-in screen the island lives in the
 * camera housing (measured through AppKit, `notch.ts`) and comes out of it only when something needs the person;
 * every other screen gets a housing drawn the size of the Mac's own. Each window's page reads the same bots, so an
 * ask answered on one screen clears on all; the panel opens only where it is pointed at.
 *
 * Each window is fixed and see-through, sized for the open panel: only the island draws in it, and clicks go through
 * everywhere else. Its page hit-tests its own animated shape (`appubot:glanceHit`), says while it is in use, from the
 * pointer arriving until its close has settled (`appubot:glanceActive`: it isn't moved meanwhile, isn't throttled,
 * and on a Mac holds the keyboard without bringing AppuBot forward), and shows its window only while there are bots
 * (`appubot:floatShow`). The windows sit above the menu bar but under system alerts, and step aside for full-screen
 * apps on their screen, but not for AppuBot's own: with its window full screen they join every full-screen Space.
 */
import { ipcMain, screen, type BrowserWindow, type Display } from 'electron';
import type { Settings } from '@appubot/protocol';
import { t } from '../core/i18n';
import { createFloatingWindow } from './floating';
import { glanceShape, ownNotch, type GlanceShape, type NotchSize } from './floatingGeometry';
import { measureNotches } from './notch';
import { mainWindow, onMainFullScreen } from './window';

type Screens = Settings['floating']['glanceScreens'];

/** a window: room for the largest open panel */
const SIZE = { width: 560, height: 680 };
/** Linux has no forwarded pointer moves for a click-through window: main reads the pointer this often instead */
const POINTER_MS = 50;

interface Island {
  win: BrowserWindow;
  displayId: number;
  /** its page is in use (the pointer on it, or a close still settling): it isn't moved meanwhile */
  active: boolean;
  moveWaiting: boolean;
}

/** by display id */
const islands = new Map<number, Island>();
let on = false;
let screens: Screens = 'all';
let notches = new Map<number, NotchSize | null>();
let measuredFor = '';
let ipcReady = false;
let pointerTimer: NodeJS.Timeout | null = null;
/** AppuBot's own window is full screen: the islands show over full-screen Spaces too */
let overFullScreen = false;
let offFullScreen: (() => void) | null = null;

const measuredOf = (d: Display): NotchSize | null | undefined => (notches.has(d.id) ? notches.get(d.id) : undefined);

/** The Mac's own housing, which screens without one draw: the first screen's that has one. */
function reference(): NotchSize | null {
  for (const d of screen.getAllDisplays()) {
    const own = ownNotch(d, process.platform, measuredOf(d));
    if (own) return own;
  }
  return null;
}

const shapeOf = (d: Display): GlanceShape => glanceShape(d, process.platform, measuredOf(d), reference());
const boundsOf = (d: Display) => ({ x: Math.round(d.bounds.x + (d.bounds.width - SIZE.width) / 2), y: d.bounds.y, ...SIZE });
const wanted = (): Display[] => (screens === 'main' ? [screen.getPrimaryDisplay()] : screen.getAllDisplays());
const islandOf = (e: Electron.IpcMainEvent): Island | undefined => [...islands.values()].find((i) => !i.win.isDestroyed() && i.win.webContents === e.sender);

/** Puts an island at the top centre of its screen with that screen's shape, unless its page is in use. */
function place(island: Island, d: Display): void {
  if (island.win.isDestroyed()) return;
  if (island.active) { island.moveWaiting = true; return; }
  island.win.setBounds(boundsOf(d));
  island.win.webContents.send('appubot:glanceShape', shapeOf(d));
}

function create(d: Display): void {
  const shape = shapeOf(d);
  const w = createFloatingWindow({
    view: 'glance',
    query: { notchWidth: String(shape.notchWidth), notchHeight: String(shape.notchHeight), band: String(shape.band), ...(shape.virtual ? { virtual: '1' } : {}) },
    title: t('main.glance.title'),
    bounds: boundsOf(d),
    anchor: 'top',
    max: SIZE,
    focusable: true,
    level: 'pop-up-menu',
    overFullScreen,
    onClosed: () => { if (islands.get(d.id)?.win === w) islands.delete(d.id); },
  });
  w.setIgnoreMouseEvents(true, { forward: true });
  w.webContents.setBackgroundThrottling(true);
  islands.set(d.id, { win: w, displayId: d.id, active: false, moveWaiting: false });
}

/** One island per wanted screen: new screens get one, gone ones lose theirs, the rest are put right. */
function sync(): void {
  if (!on) return;
  const want = wanted();
  const ids = new Set(want.map((d) => d.id));
  for (const [id, island] of islands) if (!ids.has(id)) { islands.delete(id); if (!island.win.isDestroyed()) island.win.destroy(); }
  for (const d of want) {
    const island = islands.get(d.id);
    if (island) place(island, d); else create(d);
  }
}

/** Measures the housings again when the screens (their sizes or scales) changed since the last time. */
async function measure(): Promise<void> {
  const key = screen.getAllDisplays().map((d) => `${d.id}:${d.scaleFactor}:${d.bounds.width}x${d.bounds.height}`).join(',');
  if (key === measuredFor) return;
  measuredFor = key;
  notches = await measureNotches();
  sync();
}

function changed(): void {
  sync();
  void measure();
}

function registerIpc(): void {
  if (ipcReady) return;
  ipcReady = true;
  // a page starts from its query's guess and asks once it listens: a measure that came back before then is sent again
  ipcMain.on('appubot:glanceShapeAsk', (e) => {
    const island = islandOf(e);
    const d = island && screen.getAllDisplays().find((x) => x.id === island.displayId);
    if (island && d) island.win.webContents.send('appubot:glanceShape', shapeOf(d));
  });
  ipcMain.on('appubot:glanceHit', (e, hit: boolean) => {
    const w = islandOf(e)?.win;
    if (!w) return;
    if (hit) w.setIgnoreMouseEvents(false);
    else w.setIgnoreMouseEvents(true, { forward: true });
  });
  ipcMain.on('appubot:glanceActive', (e, active: boolean) => {
    const island = islandOf(e);
    if (!island || island.active === !!active) return;
    const w = island.win;
    island.active = !!active;
    w.webContents.setBackgroundThrottling(!island.active);
    // a panel takes the keyboard without bringing AppuBot forward (Escape, a typed answer); elsewhere it never takes it
    if (process.platform === 'darwin') {
      if (island.active && !w.isFocused()) w.focus();
      else if (!island.active && w.isFocused()) w.blur();
    }
    if (!island.active && island.moveWaiting) {
      island.moveWaiting = false;
      const d = screen.getAllDisplays().find((x) => x.id === island.displayId);
      if (d) place(island, d);
    }
  });
}

function setOverFullScreen(full: boolean): void {
  if (full === overFullScreen) return;
  overFullScreen = full;
  for (const { win } of islands.values()) {
    if (!win.isDestroyed()) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: full, skipTransformProcessType: true });
  }
}

function start(): void {
  registerIpc();
  overFullScreen = mainWindow()?.isFullScreen() ?? false;
  offFullScreen = onMainFullScreen(setOverFullScreen);
  screen.on('display-added', changed);
  screen.on('display-removed', changed);
  screen.on('display-metrics-changed', changed);
  if (process.platform === 'linux') {
    pointerTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      for (const { win } of islands.values()) {
        if (win.isDestroyed() || !win.isVisible()) continue;
        const b = win.getBounds();
        win.webContents.send('appubot:glancePointer', { x: p.x - b.x, y: p.y - b.y });
      }
    }, POINTER_MS);
  }
  void measure();
}

function stop(): void {
  screen.off('display-added', changed);
  screen.off('display-removed', changed);
  screen.off('display-metrics-changed', changed);
  if (pointerTimer) { clearInterval(pointerTimer); pointerTimer = null; }
  offFullScreen?.();
  offFullScreen = null;
  for (const { win } of islands.values()) if (!win.isDestroyed()) win.destroy();
  islands.clear();
}

export function applyGlance(glance: boolean, which: Screens | undefined): void {
  screens = which ?? 'all';
  if (glance && !on) { on = true; start(); }
  else if (!glance && on) { on = false; stop(); return; }
  sync();
}
