/**
 * "Chat with Sarthak": the support chat as a panel in the main window. The renderer draws the panel's frame
 * (features/support/SupportWidget.tsx); Chatwoot's chat page (protocol `chatwootChatUrl`) is a `WebContentsView` of its
 * own laid over the panel, so Chatwoot's script never runs in the window's page (it holds the gateway's owner token).
 * The view has a sandboxed page, a session of its own (`persist:`), may only show Chatwoot's pages (any other link
 * opens in the browser) and gets no permission but notifications and copying. Its preload (preload/supportChat.ts)
 * only passes the page's `chatwoot-widget:` messages here, the way Chatwoot's React Native widget hears them: the
 * conversation's token (kept in `support-chat.json`, so the conversation is still there next time), its ✕ (closes the
 * panel) and the team's replies. Once the page has loaded it is told who is writing (Chatwoot's `set-user`: the
 * account's id, email and name when signed in) and what the team sees beside the conversation (the app, its version,
 * the OS and the plan). Collapsing only hides it, so the conversation isn't loaded again; replies that come while it is
 * hidden are counted for the page.
 *
 * A page that didn't load (no network) hides the view and tells the frame, which says so with Try again; opening the
 * panel again (or Try again) loads it afresh.
 *
 * Wire: the renderer sends `appubot:supportPanel {open, bounds (CSS px), radius, user, plan}`; main sends
 * `appubot:supportToggle {open}` (Escape in the chat, the Help menu, the tray), `appubot:supportUnread {count}` and
 * `appubot:supportFailed {failed}`.
 */
import { BrowserWindow, WebContentsView, app, ipcMain, nativeTheme, session, shell } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  chatwootChatUrl, chatwootMessage, chatwootSetup, chatwootToken, chatwootUserAgent, isChatwootClose, isChatwootPage,
  isChatwootReply, readChatwootMessage, type SupportUser,
} from '@appubot/protocol';
import type { Logger } from '../core/util';
import { attachEditMenu } from './editMenu';
import { browserMayOpen, mainWindow, showMainWindow } from './window';

const PARTITION = 'persist:support-chat';
const ALLOWED_PERMISSIONS = new Set(['notifications', 'clipboard-sanitized-write']);

interface PanelState {
  open: boolean;
  /** the panel's place in the page, in CSS pixels */
  bounds?: { x: number; y: number; width: number; height: number };
  radius?: number;
  user?: SupportUser;
  /** the account's plan ("pro", "team"; "free" without one) */
  plan?: string;
}

let view: WebContentsView | null = null;
let host: BrowserWindow | null = null;
let sessionReady = false;
/** the page has loaded and listens for messages */
let pageReady = false;
/** who the page was last told about, so it is told again only when that changes */
let toldUser = '';
let user: SupportUser = {};
let plan: string | undefined;
let unread = 0;
/** the chat page didn't load: it is loaded again on the next open */
let failed = false;
let log: Logger | undefined;

/** ERR_ABORTED: a load replaced by another (a redirect, a new loadURL), not a failure */
const ABORTED = -3;

/** Whether a `did-fail-load` means the chat page itself didn't load. */
export function pageLoadFailed(code: number, isMainFrame: boolean): boolean {
  return isMainFrame && code !== ABORTED;
}

function setFailed(on: boolean): void {
  if (failed === on) return;
  failed = on;
  tellPage('appubot:supportFailed', { failed: on });
}

const tokenFile = (): string => join(app.getPath('userData'), 'support-chat.json');

function savedToken(): string | undefined {
  try {
    const t = (JSON.parse(readFileSync(tokenFile(), 'utf8')) as { conversation?: unknown }).conversation;
    return typeof t === 'string' ? t : undefined;
  } catch { return undefined; }
}

function saveToken(token: string): void {
  if (token === savedToken()) return;
  try { writeFileSync(tokenFile(), JSON.stringify({ conversation: token })); } catch { /* the next visit starts a new conversation */ }
}

function supportSession(): Electron.Session {
  const s = session.fromPartition(PARTITION);
  if (!sessionReady) {
    sessionReady = true;
    s.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED_PERMISSIONS.has(permission)));
    s.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
    // without the app's name: Chatwoot answers a user agent with "AppuBot/…" in it as a crawler's, with an empty page
    s.setUserAgent(chatwootUserAgent(s.getUserAgent()));
  }
  return s;
}

function openOutside(url: string): void {
  if (/^(https?:|mailto:)/.test(url) && browserMayOpen(url)) void shell.openExternal(url);
}

/** Tells the window's page (the widget's owner). */
function tellPage(channel: string, payload: unknown): void {
  const w = host && !host.isDestroyed() ? host : mainWindow();
  if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

function post(messages: string[]): void {
  if (!view || view.webContents.isDestroyed() || !messages.length) return;
  const js = messages.map((m) => `window.postMessage(${JSON.stringify(m)}, location.origin);`).join('');
  void view.webContents.executeJavaScript(js, true).catch(() => undefined);
}

/** Who is writing and from where, once the page listens; the user again only when it has changed. */
function tellChat(): void {
  if (!pageReady) return;
  const key = JSON.stringify(user);
  const fresh = key !== toldUser;
  toldUser = key;
  const attributes = { app: 'desktop', app_version: app.getVersion(), platform: process.platform, arch: process.arch, ...(plan ? { plan } : {}) };
  post(chatwootSetup(fresh ? user : {}, attributes));
}

function onWidgetMessage(raw: unknown): void {
  const m = readChatwootMessage(raw);
  if (!m) return;
  const token = chatwootToken(m);
  if (token) saveToken(token);
  if (m.event === 'loaded') {
    pageReady = true;
    toldUser = '';
    post([chatwootMessage('set-color-scheme', { darkMode: nativeTheme.shouldUseDarkColors ? 'dark' : 'light' })]);
    tellChat();
  } else if (isChatwootClose(m)) {
    tellPage('appubot:supportToggle', { open: false });
  } else if (isChatwootReply(m) && view && !view.getVisible()) {
    unread += 1;
    tellPage('appubot:supportUnread', { count: unread });
  }
}

function makeView(win: BrowserWindow): WebContentsView {
  const v = new WebContentsView({
    webPreferences: {
      session: supportSession(), preload: join(__dirname, '../preload/supportChat.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true,
    },
  });
  v.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1a1a1a' : '#ffffff');
  v.setVisible(false);
  const wc = v.webContents;
  attachEditMenu(wc);
  wc.setWindowOpenHandler(({ url }) => { openOutside(url); return { action: 'deny' }; });
  wc.on('will-navigate', (e, url) => {
    if (isChatwootPage(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  wc.on('will-redirect', (e, url) => { if (!isChatwootPage(url)) e.preventDefault(); });
  wc.on('did-start-loading', () => { pageReady = false; });
  wc.on('did-fail-load', (_e, code, description, url, isMainFrame) => {
    if (!pageLoadFailed(code, isMainFrame)) return;
    log?.warn('support chat: the page did not load', { code, description, url: url.split('?')[0] });
    // the frame under it says so, with Try again
    v.setVisible(false);
    setFailed(true);
  });
  // Escape in the chat collapses it, like Escape in the window
  wc.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') { e.preventDefault(); tellPage('appubot:supportToggle', { open: false }); }
  });
  wc.on('render-process-gone', () => dropView());
  win.contentView.addChildView(v);
  win.once('closed', () => { if (host === win) dropView(); });
  void wc.loadURL(chatwootChatUrl({ conversation: savedToken() }));
  return v;
}

function dropView(): void {
  setFailed(false);
  if (view) {
    try { host?.contentView.removeChildView(view); } catch { /* window gone */ }
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }
  view = null;
  host = null;
  pageReady = false;
}

function applyPanel(win: BrowserWindow, state: PanelState): void {
  if (!state.open) {
    if (view) {
      const hadFocus = view.webContents.isFocused();
      view.setVisible(false);
      if (hadFocus && !win.isDestroyed()) win.webContents.focus();
    }
    return;
  }
  if (state.user) user = state.user;
  if (state.plan !== undefined) plan = state.plan || undefined;
  if (!view || host !== win) {
    if (view) dropView();
    view = makeView(win);
    host = win;
  } else if (failed) {
    // it didn't load last time: again, now
    setFailed(false);
    void view.webContents.loadURL(chatwootChatUrl({ conversation: savedToken() }));
  } else {
    tellChat();
  }
  if (state.bounds) {
    // the page's CSS pixels are the window's points times its zoom (100% unless the person zoomed)
    const z = win.webContents.getZoomFactor();
    const b = state.bounds;
    view.setBounds({ x: Math.round(b.x * z), y: Math.round(b.y * z), width: Math.max(1, Math.round(b.width * z)), height: Math.max(1, Math.round(b.height * z)) });
    if (state.radius) view.setBorderRadius(Math.round(state.radius * z));
  }
  if (!view.getVisible()) {
    view.setVisible(true);
    view.webContents.focus();
  }
  if (unread) { unread = 0; tellPage('appubot:supportUnread', { count: 0 }); }
}

export function registerSupportChatIpc(logger: Logger): void {
  log = logger;
  ipcMain.on('appubot:supportPanel', (e, raw: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    if (!win || win !== mainWindow() || !raw || typeof raw !== 'object') return;
    const p = raw as Record<string, unknown>;
    const b = p.bounds as Record<string, unknown> | undefined;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);
    const u = p.user as Record<string, unknown> | undefined;
    applyPanel(win, {
      open: p.open === true,
      ...(b ? { bounds: { x: num(b.x), y: num(b.y), width: num(b.width), height: num(b.height) } } : {}),
      radius: num(p.radius),
      ...(u && typeof u === 'object' ? {
        user: {
          ...(str(u.id, 120) ? { id: str(u.id, 120) } : {}),
          ...(str(u.email, 320) ? { email: str(u.email, 320) } : {}),
          ...(str(u.name, 200) ? { name: str(u.name, 200) } : {}),
        },
      } : {}),
      ...(typeof p.plan === 'string' ? { plan: str(p.plan, 40) ?? '' } : {}),
    });
  });
  // the chat page's messages, from its preload: only the view's own page is heard
  ipcMain.on('appubot:supportWidget', (e, raw: unknown) => {
    if (view && e.sender === view.webContents) onWidgetMessage(raw);
  });
}

/** The Help menu and the tray: brings the window forward and opens the chat in it. */
export function openSupportChat(): void {
  const w = showMainWindow();
  const send = () => { if (!w.isDestroyed()) w.webContents.send('appubot:supportToggle', { open: true }); };
  if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send); else send();
}
