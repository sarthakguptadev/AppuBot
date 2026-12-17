/**
 * The preload bridge (`window.appubot`, preload/api.d.ts) for the web build (appu.bot/app): what a browser can do the
 * browser does (links, the colour scheme, the microphone, files picked and saved through its own dialogs); what only a
 * window of the desktop app can do (the tray, window controls, the windows over other apps, Finder, Terminal) is a
 * no-op, and the pages that offer it say so (`IS_WEB` in lib/platform.ts).
 */
import type { AppuBotDesktopApi } from '../../../preload/api';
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

/** "Chrome", "Safari", "Firefox", "Edge": how this browser shows in a computer's device list */
export function browserName(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Edge';
  if (/Firefox\//.test(ua)) return 'Firefox';
  if (/Chrome\//.test(ua)) return 'Chrome';
  if (/Safari\//.test(ua)) return 'Safari';
  return 'Browser';
}

const OS_NAME: Record<Os, string> = { darwin: 'Mac', win32: 'Windows', linux: 'Linux' };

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
function pictureDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(PICTURE_DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(PICTURE_STORE)) r.result.createObjectStore(PICTURE_STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error ?? new Error('IndexedDB unavailable'));
  });
}
export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await pictureDb();
  return new Promise((resolve, reject) => {
    const q = db.transaction(PICTURE_STORE, 'readonly').objectStore(PICTURE_STORE).get(key);
    q.onsuccess = () => resolve(q.result as T | undefined);
    q.onerror = () => reject(q.error ?? new Error('read failed'));
  });
}
export async function kvSet(key: string, value: unknown): Promise<void> {
  const db = await pictureDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PICTURE_STORE, 'readwrite');
    if (value === undefined) tx.objectStore(PICTURE_STORE).delete(key);
    else tx.objectStore(PICTURE_STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('write failed'));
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

const noop = () => undefined;
const off = () => noop;

let mic: 'granted' | 'denied' | 'not-asked' | 'unknown' = 'unknown';

export function createWebNative(version: string): AppuBotDesktopApi {
  const os = browserOs();
  const analytics = webAnalytics();
  return {
    analytics,
    getGateway: () => Promise.reject(new Error('No local gateway in a browser')),
    platform: os,
    version,
    openExternal: async (url) => {
      if (!/^(https?:|mailto:)/i.test(url)) return;
      const tab = window.open(url, '_blank');
      if (tab) { tab.opener = null; return; }
      // kept from opening (no click behind it any more): the next click opens it
      const [{ pushToast }, { t }] = await Promise.all([import('../lib/store'), import('../lib/i18n')]);
      pushToast({ id: 'web-popup', title: t('web.popupBlocked'), level: 'warning', sticky: true, actions: [{ label: t('ctx.open'), primary: true, onClick: () => { window.open(url, '_blank')?.focus(); } }] });
    },
    supportPanel: noop,
    onSupportToggle: off,
    onSupportUnread: off,
    onSupportFailed: off,
    showInFolder: async () => undefined,
    openNotices: async () => { window.open('https://github.com/sarthakguptadev/AppuBot/blob/main/THIRD_PARTY_NOTICES.md', '_blank', 'noopener'); return true; },
    chatPicture: async (req) => {
      if (req.op === 'pick') {
        const [f] = await pickWithBrowser({ accept: 'image/png,image/jpeg,image/webp' });
        return f ? new Uint8Array(await f.arrayBuffer()) : null;
      }
      if (req.op === 'save') { await kvSet('chatPicture', req.bytes); return true; }
      if (req.op === 'load') return (await kvGet<Uint8Array>('chatPicture').catch(() => undefined)) ?? null;
      await kvSet('chatPicture', undefined).catch(() => undefined);
      return true;
    },
    pickFiles: async () => [],
    // the Marketplace's lists and a bot's file, from this host (the site and the app share appu.bot)
    directory: (async (req: { kind: 'index' | 'skills' | 'bot' | 'added'; slug?: string }) => {
      const { BOT_SLUG, parseBotFile, parseDirectoryIndex, parseSkillsIndex } = await import('@appubot/protocol');
      const read = async (path: string) => {
        const res = await fetch(path, { cache: 'no-cache', credentials: 'omit' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<unknown>;
      };
      if (req.kind === 'index') return parseDirectoryIndex(await read('/bots/index.json').catch(() => read('/directory/index.json')));
      if (req.kind === 'skills') return parseSkillsIndex(await read('/skills/index.json'));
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
    windowChrome: { place: noop, tint: noop, onFullScreen: () => noop },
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
    computerName: async () => `${browserName()} on ${OS_NAME[os]}`,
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
    glanceSeen: noop,
    onGlancePointer: off,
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
