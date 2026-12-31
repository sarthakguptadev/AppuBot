import type { AppuBotDesktopApi } from '../../../preload/api';

/** the browser preview's microphone: not asked until a Request (onboarding's Permissions step shows both) */
let previewMic: 'granted' | 'not-asked' = 'not-asked';

/** Fallback used when the preload bridge is absent (browser preview / mock mode). */
const fallback: AppuBotDesktopApi = {
  getGateway: () => Promise.reject(new Error('Preload bridge unavailable')),
  // a browser preview can look like another OS: ?platform=win32 or ?platform=linux
  platform: (['win32', 'linux'] as const).find((p) => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('platform') === p) ?? 'darwin',
  version: '0.0.0-dev',
  linkScheme: 'appubot',
  openExternal: async (url) => { window.open(url, '_blank', 'noopener'); },
  supportPanel: () => undefined,
  onSupportToggle: () => () => undefined,
  onSupportUnread: () => () => undefined,
  onSupportFailed: () => () => undefined,
  showInFolder: async () => undefined,
  openNotices: async () => false,
  pickFiles: async () => [],
  pathForFile: () => '',
  imageToJpeg: async () => null,
  fileThumbnail: async () => null,
  setTheme: async () => undefined,
  onNativeTheme: (cb) => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const h = (e: MediaQueryListEvent) => cb(e.matches);
    mq.addEventListener('change', h);
    return () => mq.removeEventListener('change', h);
  },
  getNativeTheme: async () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  windowControl: () => undefined,
  // the dev preview's page: the same size steps as CSS zoom, for this visit only
  zoom: {
    get: () => (typeof document === 'undefined' ? 1 : Number(document.documentElement.style.zoom) || 1),
    set: (f) => { if (typeof document !== 'undefined') document.documentElement.style.zoom = f === 1 ? '' : String(f); },
  },
  windowChrome: { place: () => undefined, tint: () => undefined, onFullScreen: () => () => undefined },
  openTerminal: async () => undefined,
  openSystemSettings: async () => undefined,
  requestMicrophone: async () => { previewMic = 'granted'; return 'granted'; },
  microphoneAccess: async () => previewMic,
  // the browser preview's Mac, as Finder would name it
  computerName: async () => 'Sarthak’s MacBook Pro',
  atComputer: async () => document.hasFocus(),
  relaunch: () => window.location.reload(),
  onQuitRequest: () => () => undefined,
  onQuitCancel: () => () => undefined,
  onQuitHint: () => () => undefined,
  quitAck: () => undefined,
  answerQuit: () => undefined,
  voiceBarSize: () => undefined,
  voiceBarIgnore: () => undefined,
  voiceBarClose: () => undefined,
  onVoiceBarEnd: () => () => undefined,
  showApp: () => undefined,
  floatSize: () => undefined,
  floatIgnore: () => undefined,
  floatShow: () => undefined,
  openInApp: () => undefined,
  openDashboardWindow: () => undefined,
  talkHide: () => undefined,
  onTalkKey: () => () => undefined,
  // the browser preview: this platform's default, given
  talkStatus: async () => {
    const mac = !['win32', 'linux'].includes(new URLSearchParams(window.location.search).get('platform') ?? '');
    const choices = mac ? ['Alt+Space', 'Control+Alt+Space', 'Command+Shift+Space', 'Control+Shift+Space'] : ['Control+Alt+Space', 'Control+Shift+Space', 'Alt+Shift+Space'];
    return { shortcut: choices[0]!, registered: true, choices };
  },
  // the browser preview: the mock's settings, resolved as main does (floatingGeometry.ts `heyAppuKeys`)
  heyAppuKeys: async () => {
    const { choices, shortcut } = await fallback.talkStatus();
    const { getState, macSettingsOf } = await import('./store');
    const s = macSettingsOf(getState());
    const pushToTalk = s?.floating.talk === false ? null : shortcut;
    const pick = (want: string, taken: (string | null)[]) => (choices.includes(want) && !taken.includes(want) ? want : choices.find((c) => !taken.includes(c)) ?? null);
    const talk = pick(s?.heyAppu.talkShortcut ?? '', [pushToTalk]);
    return { talk, open: pick(s?.heyAppu.openShortcut ?? '', [pushToTalk, talk]), choices, pushToTalk, openRegistered: true };
  },
  onGlanceShape: () => () => undefined,
  glanceHit: () => undefined,
  glanceActive: () => undefined,
  onGlancePointer: () => () => undefined,
  onGlanceTap: () => () => undefined,
  notchTaps: async () => ({ notch: false, missing: false }),
  calibrateNotch: () => () => undefined,
  onHeyAppuOpen: () => () => undefined,
  onHeyAppuTalk: () => () => undefined,
  heyAppuTalking: () => undefined,
  heyAppuPointer: async () => ({ x: 0, y: 0 }),
  onHeyAppuVoice: () => () => undefined,
  drawHit: () => undefined,
  onDrawPointer: () => () => undefined,
  onEndVoice: () => () => undefined,
  onNavigate: () => () => undefined,
  onAppsSignedIn: () => () => undefined,
  onImessageSignedIn: () => () => undefined,
  endVoiceBar: () => undefined,
};

/** Access the Electron preload API (or a harmless fallback). */
/** One of the app's `appubot://` links in this build's own scheme: where a sign-in in the browser comes back to. */
export const ownLink = (link: string): string => link.replace(/^appubot:/, `${native().linkScheme}:`);

/** the browser preview's stand-ins for what main does (dev/) */
export function previewNative(p: Partial<AppuBotDesktopApi>): void { Object.assign(fallback, p); }

export function native(): AppuBotDesktopApi {
  // no window at all in unit tests (Node)
  return (typeof window === 'undefined' ? undefined : (window as Partial<Window>).appubot) ?? fallback;
}
