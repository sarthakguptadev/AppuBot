/**
 * The bar this computer shows while a bot on another of the person's computers uses it (core
 * services/desktopControl.ts decides when): a small frameless window floating over everything at the top centre of
 * the display the pointer is on, every Space and full-screen apps too, never in the Dock or ⌘Tab, showing the page
 * `?view=controlbar` (renderer features/desktopControl/ControlBarApp.tsx): which bot, doing what, and Stop. It never
 * takes focus from what the person is doing, and it is kept out of screen captures, so the bot's own pictures of the
 * screen don't show it. A page that fails to load or crashes closes the window.
 */
import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { ControlBarHost } from '../core/services/desktopControl';
import { t } from '../core/i18n';

/** the bar and the room its shadow needs around it (ControlBar.module.css `.stage`) */
const SIZE = { width: 500, height: 88 };

function pageUrl(): { url?: string; file?: string; query: Record<string, string> } {
  const query = { view: 'controlbar' };
  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) return { url: `${devUrl}${devUrl.includes('?') ? '&' : '?'}${new URLSearchParams(query)}`, query };
  return { file: join(__dirname, '../renderer/index.html'), query };
}

export function createControlBarHost(): ControlBarHost {
  let bar: BrowserWindow | null = null;
  const open = (): BrowserWindow | null => (bar && !bar.isDestroyed() ? bar : null);
  return {
    show() {
      if (open()) { open()!.showInactive(); return; }
      const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const w = new BrowserWindow({
        ...SIZE,
        x: Math.round(workArea.x + (workArea.width - SIZE.width) / 2),
        y: workArea.y,
        show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
        resizable: false, movable: true, minimizable: false, maximizable: false, fullscreenable: false,
        skipTaskbar: true, alwaysOnTop: true, title: t('main.controlBar.title'),
        // macOS: an NSPanel floats over full-screen apps and takes no focus from the app in front
        ...(process.platform === 'darwin' ? { type: 'panel' as const, hiddenInMissionControl: true } : {}),
        webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
      });
      bar = w;
      w.setAlwaysOnTop(true, 'floating');
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      // the bot's screenshots of this computer leave the bar out (Linux has no such thing)
      w.setContentProtection(true);
      w.once('ready-to-show', () => { if (!w.isDestroyed()) w.showInactive(); });
      w.on('closed', () => { if (bar === w) bar = null; });
      w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      w.webContents.on('will-navigate', (e, url) => { if (url !== w.webContents.getURL()) e.preventDefault(); });
      const fail = (): void => { if (!w.isDestroyed()) w.destroy(); };
      w.webContents.on('did-fail-load', (_e, _code, _desc, _url, isMainFrame) => { if (isMainFrame) fail(); });
      w.webContents.on('render-process-gone', fail);
      const page = pageUrl();
      (page.url ? w.loadURL(page.url) : w.loadFile(page.file!, { query: page.query })).catch(fail);
    },
    hide() {
      open()?.destroy();
      bar = null;
    },
  };
}
