/** Computer use's rules that need no backend: which actions need a window, how keys and apps are named on each OS, what an action reads as. */
import type { ComputerAction } from '@appubot/protocol';
import { en, interpolate, type MessageKey, type MessageParams } from '@appubot/chat-core';
import { truncate } from '../util';

/** Pointer actions a bot may only aim at an app window (background delivery keeps the user's mouse free). */
export const NEEDS_WINDOW = new Set<ComputerAction['type']>(['click', 'double_click', 'right_click', 'drag', 'scroll', 'move']);
/** keyboard input: it goes to the window given, else to the app in front */
export const KEYBOARD = new Set<ComputerAction['type']>(['type', 'key', 'hotkey']);
/** clicks: on web content they go out as real clicks (see CuaBackend.realClick) */
export const POINTER_TYPES = new Set<ComputerAction['type']>(['click', 'double_click', 'right_click']);
export const NEEDS_WINDOW_HINT =
  "Pointer actions run in the background on an app window, so the user's own mouse keeps working. Get the window's pid and window_id " +
  '(computer_open_app or computer_list_windows), call computer_window, then target an element_token or x/y pixels of that window image.';

/* ---------- helpers ---------- */
export function parseDetail(detail: string | undefined): Record<string, unknown> {
  if (!detail) return {};
  try {
    const v = JSON.parse(detail) as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : { value: v };
  } catch { return { value: detail }; }
}

export const normMod = (m: string): string => {
  const x = m.toLowerCase();
  if (x === 'command' || x === 'meta' || x === 'super' || x === 'cmd') return 'cmd';
  if (x === 'option' || x === 'opt' || x === 'alt') return 'option';
  if (x === 'control' || x === 'ctrl') return 'ctrl';
  return x;
};

/**
 * A modifier key as Cua takes it on this OS (`os` is Node's `process.platform`). macOS: cmd/option/ctrl/shift. Windows
 * knows ctrl/shift/alt/win and Linux ctrl/shift/alt/super: there a Mac's Cmd shortcut is the Ctrl one (Cmd+S is Ctrl+S),
 * Option is Alt, and the Windows or Super key is asked for by name (win, super, meta).
 */
export function cuaModifier(m: string, os: string): string {
  if (os === 'darwin') return normMod(m);
  const x = m.toLowerCase();
  if (x === 'command' || x === 'cmd' || x === 'control' || x === 'ctrl') return 'ctrl';
  if (x === 'option' || x === 'opt' || x === 'alt') return 'alt';
  if (x === 'meta' || x === 'super' || x === 'win' || x === 'windows') return os === 'win32' ? 'win' : 'super';
  return x;
}

/** Width/height from a PNG's IHDR chunk. */
export function pngSize(b64: string): { width: number; height: number } | null {
  try {
    const buf = Buffer.from(b64.slice(0, 64), 'base64');
    if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } catch { return null; }
}

/**
 * Actions that change what's on screen, and how long the app gets to draw the result before the picture the bot
 * gets back (ms). Opening an app returns its windows instead of a picture.
 */
export const SETTLE: Partial<Record<ComputerAction['type'], number>> = {
  click: 250, double_click: 250, right_click: 250, drag: 250, scroll: 180, type: 150, key: 180, hotkey: 200, focus_window: 250,
};
/**
 * Between the steps of a batch (ms): long enough for the app to take the input in before the next one, with no
 * picture to wait for. Only the batch's last step gets its full SETTLE before the look at the end.
 */
export const STEP_GAP: Partial<Record<ComputerAction['type'], number>> = {
  click: 60, double_click: 60, right_click: 120, drag: 120, scroll: 60, type: 40, key: 40, hotkey: 80, focus_window: 150, open_app: 150,
};

/** An action as the feed may show it: a Vault secret's text never leaves the step that types it. */
export const masked = (a: ComputerAction): ComputerAction => (a.secret ? { ...a, text: '••••••' } : a);

/** An action in words: English for the bot's own log, `t` for the feed a person reads. */
export function summarizeAction(a: ComputerAction, say: (key: MessageKey, params?: MessageParams) => string = inEnglish): string {
  const done = (s: string) => (a.x !== undefined && a.y !== undefined ? say('main.action.at', { action: s, x: Math.round(a.x), y: Math.round(a.y) }) : s);
  const app = (key: MessageKey, none: MessageKey) => (a.app ? say(key, { app: a.app }) : say(none));
  switch (a.type) {
    case 'screenshot': return say('main.action.screenshot');
    case 'click': return done(say('main.action.click'));
    case 'double_click': return done(say('main.action.doubleClick'));
    case 'right_click': return done(say('main.action.rightClick'));
    case 'move': return done(say('main.action.move'));
    case 'drag': {
      const to = { toX: Math.round(a.toX ?? 0), toY: Math.round(a.toY ?? 0) };
      return a.x !== undefined && a.y !== undefined ? say('main.action.dragFrom', { x: Math.round(a.x), y: Math.round(a.y), ...to }) : say('main.action.drag', to);
    }
    case 'type': return a.secret ? say('main.action.typedSecret') : say('main.action.typed', { text: truncate(a.text ?? '', 40) });
    case 'key': case 'hotkey': return say('main.action.pressed', { key: a.key ?? '' });
    case 'scroll': {
      const direction = String(parseDetail(a.detail).direction ?? 'down');
      const word = `main.action.dir.${direction}`;
      return done(say('main.action.scrolled', { direction: word in en ? say(word as MessageKey) : direction }));
    }
    case 'open_app': return app('main.action.opened', 'main.action.openedApp');
    case 'focus_window': return app('main.action.focused', 'main.action.focusedWindow');
    case 'wait': return say('main.action.waited');
    case 'accessibility': return say('main.action.accessibility');
    case 'window': return app('main.action.lookedAt', 'main.action.lookedAtWindow');
    case 'clipboard': return say(parseDetail(a.detail).op === 'write' ? 'main.action.clipboardWrite' : 'main.action.clipboardRead');
    default: return say('main.action.ran', { cmd: String(parseDetail(a.detail).cmd ?? a.type) });
  }
}

const inEnglish = (key: MessageKey, params?: MessageParams): string => interpolate(en[key] ?? key, params);

/**
 * Long edge of the screenshots the bot works from, sent losslessly. Current Claude models read up to 2576px / 3.75MP
 * with coordinates 1:1 to pixels (bigger gets shrunk and clicks drift: a full Retina screen at 2576 wide is ~4.3MP);
 * 2048 stays under both for screens and windows, and is GPT's limit too. Live views get their own encode per device
 * (gateway, liveFrames.ts).
 */
export const AGENT_DIM = 2048;
/**
 * Long edge of the picture a bot gets back after a step in a window it has already looked at, when the window's own
 * picture is bigger: such a picture shows what the step did, and the bot has the full one from its look. A third of
 * the pixels of a full one, so a third of what the model reads for it; x/y in it are scaled back exactly (see
 * ComputerService.step).
 */
export const FOLLOW_DIM = 1280;
/** A step of a batch aimed at a label that isn't in the window yet waits this long for it (the step before may still be drawing it) */
export const LABEL_WAIT_MS = 2000;
/** How long a wait for something to show (or go) lasts at most unless the bot says, and at the very most */
export const WAIT_FOR_MS = 5000;
export const WAIT_FOR_MAX_MS = 15_000;
/** between two pictures of a window that is being waited on (each takes its own time on top) */
export const WAIT_POLL_MS = 80;
/** a window that is being waited on has its elements read again at least this often, though its picture has not changed */
export const WAIT_WALK_MS = 1000;
/** A scroll towards a row (scroll_to): how long the window's picture is watched for the scroll to show */
export const SCROLL_WATCH_MS = 700;
/** ... and, once it shows, for the window to come to rest (a long scroll may glide on for a while) */
export const SCROLL_REST_MS = 3000;
/** between two pictures of that watch, and how long the picture has to stay the same to count as at rest */
export const SCROLL_GAP_MS = 50;
export const SCROLL_STILL_MS = 150;
/** ... and how long its elements are read again for, a fifth of a second apart, when the picture moved and they have not yet */
export const SCROLL_LAG_MS = 1500;
export const SCROLL_LAG_STEP_MS = 200;
/**
 * A browser tells where a page's elements are from a copy it keeps of the page, brought up to date a while after the
 * page has moved (half a second and more, measured). So in a window with web content, an element's place is only
 * taken from a read begun this long after AppuBot's own last scroll of the window.
 */
export const WEB_PLACES_MS = 800;
/** JPEG quality when a backend only gives JPEG (the native helper) */
export const AGENT_JPEG = 0.95;
/** JPEG quality of the pictures the bot gets from Cua (lossless PNG there): small text stays sharp */
export const AGENT_QUALITY = 0.85;
/** what a device's own `computer.screenshot` call gets back (its live view adapts separately) */
export const UI_SHOT = { maxDim: 1600, quality: 0.75 };

/** Browsers by app name: their page counts as web content even when the snapshot's tree doesn't reach it. */
const BROWSERS = new Set(['safari', 'safari technology preview', 'google chrome', 'google chrome canary', 'chromium', 'arc', 'brave browser',
  'microsoft edge', 'firefox', 'firefox developer edition', 'opera', 'vivaldi', 'orion', 'helium', 'zen', 'zen browser', 'dia', 'comet', 'sigmaos', 'duckduckgo']);
/**
 * Browsers on Windows and Linux. Cua names a window's app there by its process (Windows: the executable, "msedge.exe";
 * Linux: the command or its window class, "google-chrome", "firefox") or by its product name, so both are listed.
 */
const OTHER_BROWSERS = new Set(['microsoft edge', 'msedge', 'microsoft-edge', 'microsoft-edge-stable', 'microsoft-edge-beta', 'microsoft-edge-dev',
  'google chrome', 'chrome', 'google-chrome', 'google-chrome-stable', 'google-chrome-beta', 'google-chrome-unstable', 'chromium', 'chromium-browser',
  'firefox', 'firefox-esr', 'mozilla firefox', 'firefox developer edition', 'firefox-developer-edition', 'librewolf', 'waterfox', 'floorp',
  'brave', 'brave browser', 'brave-browser', 'brave-browser-stable', 'opera', 'vivaldi', 'vivaldi-stable', 'arc', 'zen', 'zen browser', 'zen-browser', 'helium', 'yandex', 'epiphany']);

/** Is this app (as Cua names it on `os`) a web browser? */
export function isBrowserApp(name: string | undefined, os: string): boolean {
  const n = (name ?? '').toLowerCase();
  if (os === 'darwin') return BROWSERS.has(n);
  return OTHER_BROWSERS.has(n.trim().replace(/\.exe$/, ''));
}

/*
 * Accessibility roles as Cua reports them on each OS: macOS AX roles ("AXButton"), Windows UI Automation control types
 * ("Button", "Edit", "Document") and Linux AT-SPI role names ("push button", "document web").
 */

/**
 * Is this element the root of web content (a browser page, an Electron app's view)? macOS: AXWebArea. Linux: AT-SPI's
 * "document web", which only pages have. Windows: UI Automation calls a page a "Document" like any text editor's
 * area, so only one Cua marks as web content counts.
 */
export function isWebArea(os: string, role: string | undefined, inWebContent?: boolean): boolean {
  if (os === 'darwin') return role === 'AXWebArea';
  if (os === 'linux') return role === 'document web';
  return role === 'Document' && inWebContent === true;
}

/** Roles of text a window shows (a label, a calculator's display) and doesn't let you edit. */
export function staticTextRoles(os: string): Set<string> {
  return new Set(os === 'darwin' ? ['AXStaticText'] : os === 'win32' ? ['Text'] : ['label', 'static']);
}

/**
 * Is this the role of a field that takes typed text? (Linux: AT-SPI's names.) A click there asks for the keyboard,
 * which an accessibility press does not give.
 */
export function isTextField(os: string, role: string | undefined): boolean {
  if (os === 'linux') return role === 'text' || role === 'entry' || role === 'password text' || role === 'editbar';
  return false;
}

/** Kinds of field a saved item can be typed into (macOS AX, UI Automation and AT-SPI roles). */
const FIELDS: Record<string, Set<string>> = {
  darwin: new Set(['AXTextField', 'AXTextArea', 'AXComboBox', 'AXSearchField']),
  win32: new Set(['Edit', 'ComboBox', 'Spinner']),
  linux: new Set(['text', 'entry', 'password text', 'editbar', 'spin button', 'combo box']),
};
export const isField = (os: string, role: string | undefined): boolean => !!role && !!FIELDS[os]?.has(role);
/** AT-SPI's role for a password field, the one system whose element list tells it apart */
export const LINUX_PASSWORD = 'password text';

/** What a bot is told when a saved item's text is not typed, or not in full: never the text, always what to do next. */
export const SECRET_REFUSED = {
  password: 'The field there is not a password field (or no longer one), so nothing was typed. Look at the window again and name the password field by label or element. If the page shows the password as plain text, turn that off first.',
  field: 'There is no field for it there any more, so nothing was typed. Look at the window again and name the field by label or element.',
  unread: 'What kind of field that is could not be read, so nothing was typed. Look at the window again and try once more; if it stays that way, ask the user to type it themselves.',
  part: 'Typing stopped before the end, so part of it may have been typed. Look at the window again, clear the field, then fill it once more.',
  reach: 'The field could not be reached (something covers it), so nothing was typed. Look at the window again.',
} as const;

/** What a bot is told besides when a password was typed, but not plainly all of it. */
export const SECRET_NOTE = {
  unchecked: 'Whether all of it went in could not be checked: look at the window before you go on.',
  short: 'The field takes fewer characters than it has, so only the beginning went in: tell the user if the sign-in fails.',
} as const;

/** The menu bar's role (its menus, hundreds of items in some apps, crowd the element list). */
export const menuBarRole = (os: string): string => (os === 'darwin' ? 'AXMenuBar' : os === 'win32' ? 'MenuBar' : 'menu bar');

/** Controls a label most likely means when several elements carry it (macOS AX roles). */
const PRESSABLE_MAC = /button|menuitem|checkbox|radio|tab|link|popup|cell|textfield|searchfield|combobox|textarea/i;
/** The same for UI Automation and AT-SPI roles, compared without spaces ("push button", "MenuItem", "Edit", "entry"). */
const PRESSABLE_OTHER = /button|menuitem|checkbox|radio|tab|link|cell|combobox|edit|entry|listitem|treeitem|dataitem|spin/i;
export function isPressable(os: string, role: string | undefined): boolean {
  return os === 'darwin' ? PRESSABLE_MAC.test(role ?? '') : PRESSABLE_OTHER.test((role ?? '').replace(/[\s_-]+/g, ''));
}

/**
 * What Cua's launch_app gets to open an app (`app`: a name, or on Windows and Linux also a path or command), with a
 * URL or file to open in it. macOS hands the URL to the app itself (`urls`). Windows and Linux open `urls` with the
 * system's default handler instead, so a URL meant for a named app goes on its command line (browsers and most apps
 * open what they are given there). A bundle id is macOS's; on Windows Cua takes a packaged app's AUMID there, and on
 * Linux the desktop-file id it lists as `bundle_id` is matched as a name.
 */
export function launchArgs(os: string, o: { app?: string; bundleId?: string; url?: string }): Record<string, unknown> {
  if (os === 'darwin') return { name: o.bundleId ? undefined : o.app, bundle_id: o.bundleId, urls: o.url ? [o.url] : undefined };
  const args: Record<string, unknown> = {};
  if (o.bundleId) {
    if (os === 'win32') args.bundle_id = o.bundleId;
    else args.name = o.bundleId;
  } else if (o.app) {
    // Windows: a full path or an .exe goes as `path`; a name is looked up among the installed apps, then on PATH
    if (os === 'win32' && (/[\\/]/.test(o.app) || /\.exe$/i.test(o.app))) args.path = o.app;
    else args.name = o.app;
  }
  if (o.url) {
    if (args.name !== undefined || args.path !== undefined || args.bundle_id !== undefined) args.additional_arguments = [o.url];
    else args.urls = [o.url];
  }
  return args;
}

/** The running app a name means (`list_apps`' entries): its name or bundle id, else a name containing it. */
export function findRunningApp<T extends { name?: string; pid?: number; running?: boolean; bundle_id?: string }>(apps: T[], name: string, os: string): T | undefined {
  // Windows names apps by their executable too ("notepad.exe")
  const bare = (s: string) => (os === 'win32' ? s.replace(/\.exe$/i, '') : s);
  const n = bare(name.toLowerCase());
  return apps.find((a) => a.running && (bare((a.name ?? '').toLowerCase()) === n || (a.bundle_id ?? '').toLowerCase() === n))
    ?? apps.find((a) => a.running && (a.name ?? '').toLowerCase().includes(n));
}

const MAX_TEXT = 60_000;
export const clampText = (s: string): string => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '\n…(truncated)' : s);
