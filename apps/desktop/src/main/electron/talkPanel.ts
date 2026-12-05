/**
 * Push to talk: a shortcut that works in every app (Settings › General › On your screen) opens a small panel near the
 * bottom of the screen the pointer is on (renderer `features/floating/TalkApp.tsx›) that listens at once. Held, it
 * sends what was said when the keys are let go; tapped, it listens until the shortcut (or Enter) comes again. The page
 * tells the two apart: the panel takes the keyboard, so it hears the keys come up. The window is kept, hidden, after
 * use so the next press opens it at once, and closed after a while unused.
 */
import { globalShortcut, ipcMain, screen, type BrowserWindow } from 'electron';
import type { Settings } from '@appubot/protocol';
import { t } from '../core/i18n';
import { anchored, createFloatingWindow, floatingFrom, setFloatingBounds } from './floating';
import { talkShortcutChoices as choicesFor, talkShortcutFor as shortcutFor } from './floatingGeometry';
import type { Logger } from '../core/util';

const talkShortcutChoices = (): string[] => choicesFor(process.platform);
const talkShortcutFor = (setting: string): string => shortcutFor(setting, process.platform);

/** how far above the bottom of the work area the panel's bottom edge sits */
const BOTTOM_GAP = 120;
const START = { width: 460, height: 160 };
const MAX = { width: 560, height: 640 };
/** a panel hidden this long is closed (its page and its connection go); the next press makes a new one */
const IDLE_CLOSE_MS = 15 * 60_000;

let panel: BrowserWindow | null = null;
let ready = false;
let shortcut: string | null = null;
let registered = false;
let idleTimer: NodeJS.Timeout | null = null;
let log: Logger | null = null;

const live = (): BrowserWindow | null => (panel && !panel.isDestroyed() ? panel : null);

function press(): void {
  const open = live();
  if (open?.isVisible()) { open.webContents.send('appubot:talkKey', { fresh: false }); return; }
  show();
}

function show(): void {
  if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const at = { x: workArea.x + workArea.width / 2, y: workArea.y + workArea.height - BOTTOM_GAP };
  let w = live();
  if (!w) {
    ready = false;
    w = createFloatingWindow({
      view: 'talk',
      title: t('main.talk.title'),
      bounds: anchored('bottom', at, START.width, START.height),
      anchor: 'bottom',
      max: MAX,
      focusable: true,
      onClosed: () => { panel = null; ready = false; },
    });
    panel = w;
    const made = w;
    made.webContents.once('did-finish-load', () => {
      ready = true;
      if (made.isDestroyed()) return;
      made.show();
      made.focus();
      made.webContents.send('appubot:talkKey', { fresh: true });
    });
    return;
  }
  const b = w.getBounds();
  w.show();
  setFloatingBounds(w, anchored('bottom', at, b.width, b.height));
  w.focus();
  if (ready) w.webContents.send('appubot:talkKey', { fresh: true });
}

function hide(w: BrowserWindow): void {
  w.hide();
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { idleTimer = null; const p = live(); if (p && !p.isVisible()) p.destroy(); }, IDLE_CLOSE_MS);
}

/** Registers (or drops) the shortcut as Settings say: off closes the panel too. */
export function applyTalk(f: Settings['floating'], logger: Logger): void {
  log = logger;
  const want = f.talk ? talkShortcutFor(f.talkShortcut) : null;
  if (want !== shortcut || (want && !registered)) {
    if (shortcut && registered) globalShortcut.unregister(shortcut);
    shortcut = want;
    registered = false;
    if (want) {
      try { registered = globalShortcut.register(want, press); } catch (e) { log.warn('push to talk: the shortcut was refused', { shortcut: want, error: String(e) }); }
      // another app holds it: Settings says so, and another choice can be picked
      if (!registered) log.warn('push to talk: the shortcut is taken by another app', { shortcut: want });
    }
  }
  if (!f.talk) live()?.destroy();
}

/** What Settings shows: the shortcut in use, whether the system gave it to us, and the others to pick from. */
export function talkStatus(): { shortcut: string | null; registered: boolean; choices: string[] } {
  return { shortcut, registered, choices: talkShortcutChoices() };
}

export function registerTalkIpc(): void {
  ipcMain.on('appubot:talkHide', (e) => {
    const w = floatingFrom(e);
    if (w && w === live()) hide(w);
  });
}

export function stopTalk(): void {
  if (shortcut && registered) globalShortcut.unregister(shortcut);
  shortcut = null;
  registered = false;
}
