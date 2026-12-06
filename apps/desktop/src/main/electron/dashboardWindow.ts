/**
 * The Dashboard in a window of its own (2026-12-06, "or open the Dashboard in its own window"): the renderer's page at
 * `?view=dashboard`, this computer's cards, over the rest or beside the main window. One at a time: asking again
 * brings it to the front.
 */
import { join } from 'node:path';
import { BrowserWindow, shell } from 'electron';
import { appIconPath, themeBackground } from './window';

let win: BrowserWindow | null = null;

export function openDashboardWindow(): void {
  if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return; }
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 520, minHeight: 360, show: false, title: 'AppuBot · Dashboard',
    backgroundColor: themeBackground(),
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon: appIconPath() } : {}),
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.once('ready-to-show', () => win?.show());
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) void win.loadURL(`${devUrl}?view=dashboard`);
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { query: { view: 'dashboard' } });
}
