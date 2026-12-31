/**
 * The small windows AppuBot puts over other apps (push to talk, the bots at the top of the screen, the dock):
 * frameless, see-through, on every Space (and over full-screen apps, unless asked not to), never in the Dock or ⌘Tab. Each shows one view of
 * the renderer (`?view=<name>`), which reports its content's size (`appubot:floatSize`); the window fits it around an
 * anchor that stays put (the bottom centre, the top centre, or the middle of its left or right edge). Around the
 * content clicks go through to what is behind (`appubot:floatIgnore`; not on Linux, which has no forwarded mouse moves
 * to switch back with, so there the window is just the content's size). A page that fails to load or crashes closes
 * its window, so no invisible window is left taking clicks.
 */
import { join } from 'node:path';
import { BrowserWindow, ipcMain, shell, type Rectangle } from 'electron';
import { anchorPoint, anchored, type FloatAnchor } from './floatingGeometry';
import { browserMayOpen } from './window';

export { anchored, type FloatAnchor };

interface Floating {
  win: BrowserWindow;
  anchor: FloatAnchor;
  /** the largest the content may make it */
  max: { width: number; height: number };
}

const open = new Map<number, Floating>();

export interface FloatingOptions {
  view: string;
  query?: Record<string, string>;
  title: string;
  bounds: Rectangle;
  anchor: FloatAnchor;
  max: { width: number; height: number };
  /** takes the keyboard (push to talk, the dock's chat); off: it never takes focus from the app in front */
  focusable: boolean;
  /** macOS window level: over the menu bar and under system alerts (`pop-up-menu`, the notch) or over ordinary windows (`floating`) */
  level?: 'floating' | 'pop-up-menu';
  /** macOS: a click on it counts while another app is in front, instead of only bringing it the keyboard */
  firstClick?: boolean;
  /** shown over full-screen apps too (default); off: it steps aside while one has the screen */
  overFullScreen?: boolean;
  onClosed?: () => void;
}

function pageUrl(view: string, extra: Record<string, string>): { url?: string; file?: string; query: Record<string, string> } {
  const query = { view, ...extra };
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) return { url: `${devUrl}${devUrl.includes('?') ? '&' : '?'}${new URLSearchParams(query)}`, query };
  return { file: join(__dirname, '../renderer/index.html'), query };
}

export function createFloatingWindow(o: FloatingOptions): BrowserWindow {
  const w = new BrowserWindow({
    ...o.bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: o.focusable,
    acceptFirstMouse: !!o.firstClick,
    title: o.title,
    // macOS: an NSPanel floats over full-screen apps without bringing the app's other windows along, and may sit over
    // the menu bar (the notch) when its frame isn't kept under it
    ...(process.platform === 'darwin' ? { type: 'panel' as const, hiddenInMissionControl: true, enableLargerThanScreen: true } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  const id = w.webContents.id;
  open.set(id, { win: w, anchor: o.anchor, max: o.max });
  w.setAlwaysOnTop(true, o.level ?? 'floating');
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: o.overFullScreen ?? true, skipTransformProcessType: true });
  w.on('closed', () => { open.delete(id); o.onClosed?.(); });
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/.test(url) && browserMayOpen(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => { if (url !== w.webContents.getURL()) e.preventDefault(); });
  const fail = (): void => { if (!w.isDestroyed()) w.destroy(); };
  w.webContents.on('did-fail-load', (_e, _code, _desc, _url, isMainFrame) => { if (isMainFrame) fail(); });
  w.webContents.on('render-process-gone', fail);
  const page = pageUrl(o.view, o.query ?? {});
  (page.url ? w.loadURL(page.url) : w.loadFile(page.file!, { query: page.query })).catch(fail);
  return w;
}

/** Moves a floating window so its anchor sits at `at`, its size kept. */
export function placeFloating(w: BrowserWindow, at: { x: number; y: number }): void {
  const f = open.get(w.webContents.id);
  if (!f || w.isDestroyed()) return;
  const b = w.getBounds();
  w.setBounds(anchored(f.anchor, at, b.width, b.height));
}

/** The floating window an IPC message came from, if any. */
export function floatingFrom(e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): BrowserWindow | null {
  const f = open.get(e.sender.id);
  return f && !f.win.isDestroyed() ? f.win : null;
}

export function registerFloatingIpc(): void {
  ipcMain.on('appubot:floatSize', (e, size: { width: number; height: number }) => {
    const f = open.get(e.sender.id);
    if (!f || f.win.isDestroyed() || !size) return;
    const w = f.win;
    // the page measures in its own CSS pixels; Chromium keeps a zoom per origin, so the main window's zoom applies here too
    const zoom = w.webContents.getZoomFactor() || 1;
    const width = Math.max(24, Math.min(f.max.width, Math.ceil((Number(size.width) || 0) * zoom)));
    const height = Math.max(24, Math.min(f.max.height, Math.ceil((Number(size.height) || 0) * zoom)));
    const b = w.getBounds();
    if (b.width === width && b.height === height) return;
    w.setBounds(anchored(f.anchor, anchorPoint(f.anchor, b), width, height));
  });
  // the page has something to show, or nothing: a window shows (never taking the keyboard) only once its page says so
  ipcMain.on('appubot:floatShow', (e, show: boolean) => {
    const w = floatingFrom(e);
    if (!w) return;
    if (show && !w.isVisible()) w.showInactive();
    else if (!show && w.isVisible()) w.hide();
  });
  ipcMain.on('appubot:floatIgnore', (e, ignore: boolean) => {
    const w = floatingFrom(e);
    // Linux has no `forward`: a click-through window would never hear the pointer come back
    if (!w || process.platform === 'linux') return;
    if (ignore) w.setIgnoreMouseEvents(true, { forward: true });
    else w.setIgnoreMouseEvents(false);
  });
}
