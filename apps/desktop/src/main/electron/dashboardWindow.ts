/**
 * The Dashboard in a window of its own (`?view=dashboard`): this computer's board and nothing else, no rail and no
 * chat list. One at a time: opening it again brings the open one forward (restored if minimised). It opens hidden and
 * shows when its page is ready, takes the main window's chrome (macOS's traffic lights over the page's header, the
 * system's window buttons elsewhere) and closes with the main window.
 */
import { join } from 'node:path';
import { BrowserWindow, ipcMain, shell } from 'electron';
import { t } from '../core/i18n';
import { attachEditMenu } from './editMenu';
import { frameMayNavigate } from './frameGuard';
import { appIconPath, browserMayOpen, isHeadless, mainWindow, tellFullScreen, themeBackground, titleBarOverlay, windowButtonsAt } from './window';

let board: BrowserWindow | null = null;

/** the page's 38px header: the system's window buttons sit in it (Windows, Linux) */
const HEADER = 38;
/** the middle of that bar's words, where macOS's traffic lights go */
export const DASHBOARD_LIGHTS = 21;
export const DASHBOARD_WINDOW = { width: 1180, height: 780, minWidth: 900, minHeight: 480 } as const;

export function dashboardWindow(): BrowserWindow | null { return board && !board.isDestroyed() ? board : null; }

/** Windows and Linux: its background and window buttons follow the light or dark theme. */
export function themeDashboardWindow(): void {
  const w = dashboardWindow();
  if (!w || process.platform === 'darwin') return;
  w.setBackgroundColor(themeBackground());
  try { w.setTitleBarOverlay({ ...titleBarOverlay(), height: HEADER }); } catch { /* no overlay on this window */ }
}

/** Windows and Linux: its window buttons on the colour of the strip under them (the page reports it). */
export function tintDashboardButtons(color: string, height?: number): void {
  const w = dashboardWindow();
  if (!w || process.platform === 'darwin') return;
  try { w.setTitleBarOverlay({ ...titleBarOverlay(), height: height ?? HEADER, color }); } catch { /* no overlay on this window */ }
}

/** Opens the Dashboard's window, or brings the open one forward. */
export function openDashboardWindow(): BrowserWindow {
  const open = dashboardWindow();
  if (open) {
    if (open.isMinimized()) open.restore();
    open.show();
    open.focus();
    return open;
  }
  const w = new BrowserWindow({
    width: DASHBOARD_WINDOW.width,
    height: DASHBOARD_WINDOW.height,
    minWidth: DASHBOARD_WINDOW.minWidth,
    minHeight: DASHBOARD_WINDOW.minHeight,
    show: false,
    title: t('main.dashboardWindow.title'),
    ...(process.platform === 'darwin'
      ? {
        titleBarStyle: 'hiddenInset' as const,
        trafficLightPosition: windowButtonsAt(1, DASHBOARD_LIGHTS),
        vibrancy: 'under-window' as const, visualEffectState: 'followWindow' as const, backgroundColor: '#00000000',
      }
      : {
        titleBarStyle: 'hidden' as const,
        titleBarOverlay: { ...titleBarOverlay(), height: HEADER },
        autoHideMenuBar: true,
        backgroundColor: themeBackground(),
        ...(process.platform === 'linux' ? { icon: appIconPath() } : {}),
      }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: true,
    },
  });
  board = w;
  tellFullScreen(w);
  w.once('ready-to-show', () => {
    if (w.isDestroyed()) return;
    if (isHeadless()) { w.setOpacity(0); w.setIgnoreMouseEvents(true); w.showInactive(); } else w.show();
  });
  // the page's own title would replace the window's: it keeps the page's name
  w.on('page-title-updated', (e) => e.preventDefault());
  w.on('closed', () => { if (board === w) board = null; });
  attachEditMenu(w.webContents);
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:|^mailto:/.test(url) && browserMayOpen(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  w.webContents.on('will-navigate', (e, url) => {
    if (url !== w.webContents.getURL()) {
      e.preventDefault();
      if (/^https?:/.test(url) && browserMayOpen(url)) void shell.openExternal(url);
    }
  });
  // a card's own page can't send itself anywhere else (frameGuard.ts)
  w.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && !frameMayNavigate(e.frame?.url, e.url)) e.preventDefault();
  });
  // a page that can't load, or whose renderer is gone, takes its window with it
  const fail = (): void => { if (!w.isDestroyed()) w.destroy(); };
  w.webContents.on('did-fail-load', (_e, _code, _desc, _url, isMainFrame) => { if (isMainFrame) fail(); });
  w.webContents.on('render-process-gone', fail);
  const query = { view: 'dashboard' };
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  const loading = devUrl
    ? w.loadURL(`${devUrl}${devUrl.includes('?') ? '&' : '?'}${new URLSearchParams(query)}`)
    : w.loadFile(join(__dirname, '../renderer/index.html'), { query });
  loading.catch(fail);
  // it goes with the main window
  mainWindow()?.once('closed', () => dashboardWindow()?.destroy());
  return w;
}

export function registerDashboardWindowIpc(): void {
  // only the main window opens it (the board's header button, the rail's menu)
  ipcMain.on('appubot:openDashboardWindow', (e) => { if (e.sender === mainWindow()?.webContents) openDashboardWindow(); });
}
