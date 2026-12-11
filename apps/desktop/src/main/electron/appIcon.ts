/**
 * The app icon picked in Settings › Appearance (`settings.appIcon`: resources/app-icons), drawn where a running app
 * can change it: the Dock's on macOS (for the default, the bundle's own icon comes back), every window's and so the
 * taskbar's on Windows and Linux. What the system draws from the installed files keeps the default: Finder, Launchpad
 * and the Dock while the app isn't running, Explorer, the Start menu and pinned shortcuts, Linux launchers.
 */
import { join } from 'node:path';
import { app, BrowserWindow } from 'electron';
import type { AppIcon } from '@appubot/protocol';
import type { Core } from '../core/app';

/** What to draw for a pick: the Dock's picture on macOS (null: the bundle's own), the windows' elsewhere. */
export interface AppIconFiles { dock?: string | null; window?: string }

/** The files for an icon pick (`resources`: the app's resources folder, packaged or not). */
export function appIconFiles(id: AppIcon | undefined, platform: NodeJS.Platform, packaged: boolean, resources: string): AppIconFiles {
  const pick = id ?? 'default';
  if (platform === 'darwin') {
    // a dev run is Electron's own app: its default is our glass icon on macOS's grid (make-icon.mjs dock-icon.png)
    if (pick === 'default') return { dock: packaged ? null : join(resources, 'dock-icon.png') };
    return { dock: join(resources, 'app-icons', `${pick}-mac.png`) };
  }
  // Windows takes an .ico (every size, so the title bar and taskbar stay sharp); Linux a PNG
  if (platform === 'win32') return { window: join(resources, 'app-icons', `${pick}.ico`) };
  return { window: pick === 'default' ? join(resources, 'icon.png') : join(resources, 'app-icons', `${pick}.png`) };
}

export interface AppIconHost {
  platform: NodeJS.Platform;
  packaged: boolean;
  resources: string;
  setDock(file: string | null): void;
  /** every open window, and the ones opened after */
  setWindows(file: string): void;
}

/**
 * Draws the pick now and again whenever it changes. At launch the default is left to the system (the bundle's icon,
 * the .exe's, the window's own on Linux), except in a dev run on macOS, whose Dock would show Electron's.
 */
export function followAppIcon(read: () => AppIcon | undefined, onChange: (fn: () => void) => () => void, host: AppIconHost): () => void {
  let last: AppIcon | null = null;
  const check = (): void => {
    const id = read() ?? 'default';
    if (id === last) return;
    const first = last === null;
    last = id;
    if (first && id === 'default' && (host.platform !== 'darwin' || host.packaged)) return;
    const files = appIconFiles(id, host.platform, host.packaged, host.resources);
    if (files.dock !== undefined) host.setDock(files.dock);
    if (files.window) host.setWindows(files.window);
  };
  check();
  return onChange(check);
}

const resourcesDir = (): string => (app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources'));

/** Follows this computer's `settings.appIcon`. */
export function startAppIcon(core: Core): () => void {
  let windowIcon: string | null = null;
  const created = (_e: unknown, win: BrowserWindow): void => { if (windowIcon) win.setIcon(windowIcon); };
  app.on('browser-window-created', created);
  const stop = followAppIcon(
    () => core.services.settings.get().appIcon,
    (fn) => core.ctx.bus.on(({ event }) => { if (event === 'settings.updated') fn(); }),
    {
      platform: process.platform,
      packaged: app.isPackaged,
      resources: resourcesDir(),
      // null puts the bundle's own icon back (Electron's types only list a picture or a path)
      setDock: (file) => app.dock?.setIcon(file as string),
      setWindows: (file) => {
        windowIcon = file;
        for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.setIcon(file);
      },
    },
  );
  return () => { stop(); app.off('browser-window-created', created); };
}
