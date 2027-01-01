/**
 * The preload bridge (`window.appubot`, preload/api.d.ts) for the web build (appu.bot/app): what a browser can do the
 * browser does (links, the colour scheme, the microphone, files picked and saved through its own dialogs); what only a
 * window of the desktop app can do (the tray, window controls, the windows over other apps, Finder, Terminal) is a
 * no-op, and the pages that offer it say so (`IS_WEB` in lib/platform.ts).
 */
import type { AppuBotDesktopApi } from '../../../preload/api';
import { browserTitle, readBrowser } from './browserInfo';
import { storageIsMine } from './ownStorage';
import { webAnalytics } from './webAnalytics';

type Os = AppuBotDesktopApi['platform'];

/** the visitor's OS, for shortcut labels and wording (⌘ on a Mac, Ctrl elsewhere) */
export function browserOs(): Os {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  const p = (nav.userAgentData?.platform || navigator.platform || navigator.userAgent).toLowerCase();
  if (p.includes('mac') || p.includes('iphone') || p.includes('ipad')) return 'darwin';
  if (p.includes('win')) return 'win32';
  return 'linux';
}

/** Files picked with the browser's own dialog (`accept` from the filters), or none when it is closed. */
export function pickWithBrowser(opts: { multiple?: boolean; accept?: string } = {}): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = !!opts.multiple;
    if (opts.accept) input.accept = opts.accept;
    input.style.display = 'none';
    let done = false;
    const finish = (files: File[]) => { if (done) return; done = true; input.remove(); resolve(files); };
    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => finish([]));
    document.body.appendChild(input);
    input.click();
  });
}

/** the picture behind the chat, kept in this browser (localStorage can't hold a screen-sized picture: IndexedDB) */
const PICTURE_DB = 'appubot-web';
const PICTURE_STORE = 'kv';
let db: Promise<IDBDatabase> | null = null;
/** the one open database (opened again once the browser closes it) */
function pictureDb(): Promise<IDBDatabase> {
  return (db ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(PICTURE_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(PICTURE_STORE)) r.result.createObjectStore(PICTURE_STORE); };
    r.onsuccess = () => {
      r.result.onclose = () => { db = null; };
      r.result.onversionchange = () => { r.result.close(); db = null; };
      resolve(r.result);
    };
    r.onerror = () => { db = null; reject(r.error ?? new Error('IndexedDB unavailable')); };
  }));
}
export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await pictureDb();
  return new Promise((resolve, reject) => {
    const q = db.transaction(PICTURE_STORE, 'readonly').objectStore(PICTURE_STORE).get(key);
    q.onsuccess = () => resolve(q.result as T | undefined);
    q.onerror = () => reject(q.error ?? new Error('read failed'));
  });
}
/** Keeps a value (`undefined`: forgets it); a page whose person is gone keeps nothing more. */
export async function kvSet(key: string, value: unknown): Promise<void> {
  if (value !== undefined && !storageIsMine()) return;
  const db = await pictureDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PICTURE_STORE, 'readwrite');
    if (value === undefined) tx.objectStore(PICTURE_STORE).delete(key);
    else tx.objectStore(PICTURE_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('write failed'));
  });
}
/** Writes what `edit` makes of a kept value, with anything else that goes with it (`undefined`: forgotten), all or nothing. */
export async function kvChange<T>(key: string, edit: (was: T | undefined) => Record<string, unknown>): Promise<void> {
  const db = await pictureDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PICTURE_STORE, 'readwrite');
    const store = tx.objectStore(PICTURE_STORE);
    const q = store.get(key);
    q.onsuccess = () => { for (const [k, v] of Object.entries(edit(q.result as T | undefined))) { if (v === undefined) store.delete(k); else store.put(v, k); } };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('write failed'));
  });
}
export async function kvKeys(): Promise<string[]> {
  const db = await pictureDb();
  return new Promise((resolve, reject) => {
    const q = db.transaction(PICTURE_STORE, 'readonly').objectStore(PICTURE_STORE).getAllKeys();
    q.onsuccess = () => resolve(q.result.map(String));
    q.onerror = () => reject(q.error ?? new Error('read failed'));
  });
}

/** the system's Reduce transparency, in the browsers that pass it on */
const LESS_CLEAR = '(prefers-reduced-transparency: reduce)';

/** the Marketplace's lists are read once in this long, however often its page opens */
const LIST_KEPT_MS = 30 * 60_000;
/** a list this host doesn't have (one with no site beside the app) isn't asked for again for this long */
const LIST_MISSING_MS = 5 * 60_000;
const lists = new Map<string, { until: number; body: Promise<unknown> }>();
class NoSuchList extends Error {}

function keptList(path: string, read: (path: string) => Promise<unknown>): Promise<unknown> {
  const have = lists.get(path);
  if (have && Date.now() < have.until) return have.body;
  const entry = { until: Date.now() + LIST_KEPT_MS, body: read(path) };
  lists.set(path, entry);
  // a failure that may pass (offline, the site down) is asked again the next time
  entry.body.catch((e: unknown) => { entry.until = e instanceof NoSuchList ? Date.now() + LIST_MISSING_MS : 0; });
  return entry.body;
}

const noop = () => undefined;
const off = () => noop;

function heard<T>(): { on: (cb: (v: T) => void) => () => void; tell: (v: T) => void } {
  const all = new Set<(v: T) => void>();
  return { on: (cb) => { all.add(cb); return () => { all.delete(cb); }; }, tell: (v) => { for (const cb of all) cb(v); } };
}

/** The support chat (webSupport.ts), fetched the first time it is opened. */
function support(version: string, platform: Os): Pick<AppuBotDesktopApi, 'supportPanel' | 'onSupportToggle' | 'onSupportUnread' | 'onSupportFailed'> {
  const toggle = heard<{ open: boolean }>();
  const unread = heard<{ count: number }>();
  const failed = heard<{ failed: boolean }>();
  const tell = { close: () => toggle.tell({ open: false }), unread: (count: number) => unread.tell({ count }), failed: (f: boolean) => failed.tell({ failed: f }) };
  let chat: Promise<ReturnType<typeof import('./webSupport')['webSupport']>> | undefined;
  return {
    supportPanel: (s) => {
      if (!chat && !s.open) return;
      chat ??= import('./webSupport').then((m) => m.webSupport({ version, platform }, tell));
      chat.then((show) => show(s), () => { chat = undefined; tell.failed(true); });
    },
    onSupportToggle: toggle.on,
    onSupportUnread: unread.on,
    onSupportFailed: failed.on,
  };
}

let mic: 'granted' | 'denied' | 'not-asked' | 'unknown' = 'unknown';

export function createWebNative(version: string): AppuBotDesktopApi {
  const os = browserOs();
  const analytics = webAnalytics();
  return {
    analytics,
    getGateway: () => Promise.reject(new Error('No local gateway in a browser')),
    platform: os,
    version,
    linkScheme: 'appubot',
    openExternal: async (url) => {
      if (!/^(https?:|mailto:)/i.test(url)) return;
      const tab = window.open(url, '_blank');
      if (tab) { tab.opener = null; return; }
      // kept from opening (no click behind it any more): the next click opens it
      const [{ pushToast }, { t }] = await Promise.all([import('../lib/store'), import('../lib/i18n')]);
      pushToast({ id: 'web-popup', title: t('web.popupBlocked'), level: 'warning', sticky: true, actions: [{ label: t('ctx.open'), primary: true, onClick: () => { window.open(url, '_blank')?.focus(); } }] });
    },
    ...support(version, os),
    showInFolder: async () => undefined,
    openNotices: async () => { window.open('https://github.com/sarthakguptadev/AppuBot/blob/main/THIRD_PARTY_NOTICES.md', '_blank', 'noopener'); return true; },
    chatPicture: async (req) => {
      if (req.op === 'pick') {
        const [f] = await pickWithBrowser({ accept: 'image/png,image/jpeg,image/webp' });
        return f ? new Uint8Array(await f.arrayBuffer()) : null;
      }
      if (req.op === 'save') { await kvSet('chatPicture', req.bytes); return true; }
      if (req.op === 'load') return !storageIsMine() ? null : (await kvGet<Uint8Array>('chatPicture').catch(() => undefined)) ?? null;
      await kvSet('chatPicture', undefined).catch(() => undefined);
      return true;
    },
    pickFiles: async () => [],
    // the Marketplace's lists and a bot's file, from this host (the site and the app share appu.bot)
    directory: (async (req: { kind: 'index' | 'skills' | 'bot' | 'added'; slug?: string }) => {
      const { BOT_SLUG, parseBotFile, parseDirectoryIndex, parseSkillsIndex } = await import('@appubot/protocol');
      const read = async (path: string) => {
        const res = await fetch(path, { cache: 'no-cache', credentials: 'omit' });
        if (res.status === 404) throw new NoSuchList('HTTP 404');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<unknown>;
      };
      if (req.kind === 'index') return parseDirectoryIndex(await keptList('/bots/index.json', read).catch(() => keptList('/directory/index.json', read)));
      if (req.kind === 'skills') return parseSkillsIndex(await keptList('/skills/index.json', read));
      const slug = String(req.slug ?? '');
      if (!BOT_SLUG.test(slug)) throw new Error('not a directory slug');
      if (req.kind === 'bot') return parseBotFile(await read(`/directory/${slug}.appubot`));
      void fetch(`/app/api/directory/${slug}/add`, { method: 'POST', credentials: 'omit' }).catch(() => undefined);
      return null;
    }) as AppuBotDesktopApi['directory'],
    pathForFile: () => '',
    imageToJpeg: async () => null,
    fileThumbnail: async () => null,
    setTheme: async () => undefined,
    setLanguage: (code) => { document.documentElement.lang = code; },
    onNativeTheme: (cb) => {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const h = (e: MediaQueryListEvent) => cb(e.matches);
      mq.addEventListener('change', h);
      return () => mq.removeEventListener('change', h);
    },
    getNativeTheme: async () => window.matchMedia('(prefers-color-scheme: dark)').matches,
    windowControl: noop,
    // a browser tab has its own zoom (Interface size isn't offered there)
    zoom: { get: () => 1, set: noop },
    windowChrome: {
      place: noop, tint: noop, onFullScreen: () => noop,
      reducedTransparency: async () => window.matchMedia(LESS_CLEAR).matches,
      onReducedTransparency: (cb) => {
        const mq = window.matchMedia(LESS_CLEAR);
        const h = (e: MediaQueryListEvent) => cb(e.matches);
        mq.addEventListener('change', h);
        return () => mq.removeEventListener('change', h);
      },
    },
    openTerminal: async () => undefined,
    openSystemSettings: async () => undefined,
    requestMicrophone: async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((tr) => tr.stop());
        mic = 'granted';
      } catch { mic = 'denied'; }
      return mic === 'granted' ? 'granted' : 'denied';
    },
    microphoneAccess: async () => {
      try {
        const p = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        return p.state === 'granted' ? 'granted' : p.state === 'denied' ? 'denied' : 'not-asked';
      } catch { return mic; }
    },
    computerName: async () => browserTitle(readBrowser()),
    atComputer: async () => document.visibilityState === 'visible' && document.hasFocus(),
    relaunch: () => window.location.reload(),
    onQuitRequest: off,
    onQuitCancel: off,
    onQuitHint: off,
    quitAck: noop,
    answerQuit: noop,
    voiceBarSize: noop,
    voiceBarIgnore: noop,
    voiceBarClose: noop,
    onVoiceBarEnd: off,
    showApp: () => window.focus(),
    floatSize: noop,
    floatIgnore: noop,
    floatShow: noop,
    openInApp: noop,
    openDashboardWindow: noop,
    talkHide: noop,
    onTalkKey: off,
    talkStatus: async () => ({ shortcut: '', registered: false, choices: [] }),
    heyAppuKeys: async () => null,
    onGlanceShape: off,
    glanceHit: noop,
    glanceActive: noop,
    onGlancePointer: off,
    onGlanceTap: off,
    notchTaps: async () => ({ notch: false, missing: false }),
    calibrateNotch: off,
    onHeyAppuOpen: off,
    onHeyAppuTalk: off,
    heyAppuTalking: noop,
    heyAppuPointer: async () => ({ x: 0, y: 0 }),
    onHeyAppuVoice: off,
    drawHit: noop,
    onDrawPointer: off,
    onEndVoice: off,
    onNavigate: off,
    onAppsSignedIn: off,
    onImessageSignedIn: off,
    endVoiceBar: noop,
  };
}
