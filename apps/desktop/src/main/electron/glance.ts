/**
 * The bots at the top of the screen (Settings › General › On your screen), drawn by the renderer's
 * `features/floating/GlanceApp.tsx`: one window at the top centre of every screen (or only the main one, as the
 * setting says), added and removed as screens come and go. On a MacBook's built-in screen the island lives in the
 * camera housing (measured through AppKit, `notch.ts`) and comes out of it only when something needs the person;
 * every other screen gets a housing drawn the size of the Mac's own. Each window's page reads the same bots, so an
 * ask answered on one screen clears on all; the panel opens only where it is pointed at.
 *
 * Each window is fixed and see-through, sized for the open panel: only the island draws in it, and clicks go through
 * everywhere else. Its page hit-tests its own animated shape (`appubot:glanceHit`), says while it is in use, from the
 * pointer arriving until its close has settled (`appubot:glanceActive`: it isn't moved meanwhile, isn't throttled, and
 * on a Mac holds the keyboard without bringing AppuBot forward), and shows its window only while there are bots
 * (`appubot:floatShow`). On Linux and a Mac main reads the pointer and tells the page (`appubot:glancePointer`): a
 * Mac's only as it moves by the housing, or anywhere while the island is in use or taking clicks, so a click on the
 * island counts while another app is in front (`firstClick`), and a pointer beside the housing opens nothing. A
 * finger's tap on a MacBook's housing opens the panel too, and the next one closes it (`appubot:glanceTap`). The
 * windows sit above the menu bar but under system alerts, and step aside for full-screen apps on their screen, but not
 * for AppuBot's own: with its window full screen they join every full-screen Space.
 *
 * With Hey Appu on (`settings.heyAppu.enabled`) the islands are there even when the bots aren't asked for (then they
 * show Hey Appu alone), they are kept out of screen captures unless the person lets the model see AppuBot
 * (`seeAppu`), and its open shortcut opens the island under the pointer with the keyboard in its ask box. Its talk key
 * makes the island under the pointer listen (`heyAppuTalk`); that island is Hey Appu's voice from then on, the one that
 * reads answers aloud (at first the main screen's).
 */
import { ipcMain, powerMonitor, screen, type BrowserWindow, type Display } from 'electron';
import type { Settings } from '@appubot/protocol';
import type { NotchCalibration } from '../../preload/api';
import { t } from '../core/i18n';
import { createFloatingWindow } from './floating';
import { glanceShape, nearHousing, ownNotch, type GlanceShape, type NotchSize } from './floatingGeometry';
import { measureNotches } from './notch';
import { calibrateNotchTaps, notchTapsMissing, watchNotchTaps, type TapSensitivity } from './notchTaps';
import { mainWindow, onMainFullScreen } from './window';

type Screens = Settings['floating']['glanceScreens'];

/** a window: room for the largest open panel */
const SIZE = { width: 560, height: 680 };
/**
 * How often main reads the pointer for the pages. Linux has no forwarded pointer moves for a click-through window; a Mac
 * forwards them, but not reliably while another app is in front, and then a click on the housing would go through it.
 */
const POINTER_MS = process.platform === 'darwin' ? 80 : 50;

interface Island {
  win: BrowserWindow;
  displayId: number;
  /** its page is in use (the pointer on it, or a close still settling): it isn't moved meanwhile */
  active: boolean;
  moveWaiting: boolean;
  /** Hey Appu is listening there (the talk key): it isn't throttled, and on a Mac it hears the keys come up */
  talking: boolean;
  /** the pointer is on it: its window takes the clicks */
  hit: boolean;
  /** where a Mac's page was last told the pointer is, and whether that was by the housing */
  told: { x: number; y: number; near: boolean } | null;
}

/** by display id */
const islands = new Map<number, Island>();
let on = false;
let screens: Screens = 'all';
let notches = new Map<number, NotchSize | null>();
let measuredFor = '';
let ipcReady = false;
/** the Swift helper, which feels a finger on the housing (`notchTaps.ts`) */
let tapHelper: string | undefined;
/** how light a tap counts, and what to do when this Mac can't feel one; null: taps are off, and no sensor is read */
let tapping: { sensitivity: TapSensitivity; missing: () => void } | null = null;
let offTaps: (() => void) | null = null;
/** what `offTaps` ends was started with */
let tapsAt: TapSensitivity | null = null;
let tapsFelt = false;
/** Settings' Calibrate is on: it has the sensors, and a tap opens nothing */
let offCalibration: (() => void) | null = null;
/** the Mac sleeps, or its screen is locked (it may wake locked): no tap counts */
let asleep = false;
let locked = false;
let pointerTimer: NodeJS.Timeout | null = null;
/** AppuBot's own window is full screen: the islands show over full-screen Spaces too */
let overFullScreen = false;
let offFullScreen: (() => void) | null = null;
/** the bots show on the islands (off: Hey Appu alone) */
let bots = true;
/** kept out of screen captures: Hey Appu is on and its model may not see AppuBot's own windows */
let hidden = false;
/** the screen whose island is Hey Appu's voice (the last one talked to; at first the main screen): it reads answers aloud */
let voiceDisplay: number | null = null;

const measuredOf = (d: Display): NotchSize | null | undefined => (notches.has(d.id) ? notches.get(d.id) : undefined);

/** The Mac's own housing, which screens without one draw: the first screen's that has one. */
function reference(): NotchSize | null {
  for (const d of screen.getAllDisplays()) {
    const own = ownNotch(d, process.platform, measuredOf(d));
    if (own) return own;
  }
  return null;
}

const shapeOf = (d: Display): GlanceShape => ({ ...glanceShape(d, process.platform, measuredOf(d), reference()), ...(tapsFelt && d.id === housed()?.id ? { taps: true } : {}) });
const boundsOf = (d: Display) => ({ x: Math.round(d.bounds.x + (d.bounds.width - SIZE.width) / 2), y: d.bounds.y, ...SIZE });
const wanted = (): Display[] => (screens === 'main' ? [screen.getPrimaryDisplay()] : screen.getAllDisplays());
const islandOf = (e: Electron.IpcMainEvent): Island | undefined => [...islands.values()].find((i) => !i.win.isDestroyed() && i.win.webContents === e.sender);

/** Puts an island at the top centre of its screen with that screen's shape, unless its page is in use. */
function place(island: Island, d: Display): void {
  if (island.win.isDestroyed()) return;
  if (island.active || island.talking) { island.moveWaiting = true; return; }
  island.win.setBounds(boundsOf(d));
  island.win.webContents.send('appubot:glanceShape', shapeOf(d));
}

function create(d: Display): void {
  const shape = shapeOf(d);
  const w = createFloatingWindow({
    view: 'glance',
    query: { notchWidth: String(shape.notchWidth), notchHeight: String(shape.notchHeight), band: String(shape.band), ...(shape.virtual ? { virtual: '1' } : {}), ...(bots ? {} : { bots: 'off' }) },
    title: t('main.glance.title'),
    bounds: boundsOf(d),
    anchor: 'top',
    max: SIZE,
    focusable: true,
    level: 'pop-up-menu',
    firstClick: true,
    overFullScreen,
    onClosed: () => { if (islands.get(d.id)?.win === w) islands.delete(d.id); },
  });
  w.setIgnoreMouseEvents(true, { forward: true });
  w.setContentProtection(hidden);
  w.webContents.setBackgroundThrottling(true);
  islands.set(d.id, { win: w, displayId: d.id, active: false, moveWaiting: false, talking: false, hit: false, told: null });
}

/** The island that speaks for Hey Appu: the last one talked to while it is there, else the main screen's. */
function voiceIsland(): Island | undefined {
  const live = (i: Island | undefined) => (i && !i.win.isDestroyed() ? i : undefined);
  return live(voiceDisplay === null ? undefined : islands.get(voiceDisplay)) ?? live(islands.get(screen.getPrimaryDisplay().id)) ?? [...islands.values()].find((i) => !i.win.isDestroyed());
}

/** Tells every island whether it is Hey Appu's voice now. */
function sendVoice(): void {
  const voice = voiceIsland();
  for (const i of islands.values()) if (!i.win.isDestroyed()) i.win.webContents.send('appubot:heyAppuVoice', i === voice);
}

/** One island per wanted screen: new screens get one, gone ones lose theirs, the rest are put right. */
function sync(): void {
  if (!on) return;
  const want = wanted();
  const ids = new Set(want.map((d) => d.id));
  for (const [id, island] of islands) if (!ids.has(id)) { islands.delete(id); if (!island.win.isDestroyed()) island.win.destroy(); }
  for (const d of want) {
    const island = islands.get(d.id);
    if (island) place(island, d); else create(d);
  }
  sendVoice();
  watchTaps();
}

/** A finger's tap on the housing opens that screen's panel, or closes it. */
function tapped(): void {
  const d = housed();
  const win = d && islands.get(d.id)?.win;
  if (win && !win.isDestroyed() && win.isVisible()) win.webContents.send('appubot:glanceTap');
}

const housed = (): Display | undefined => screen.getAllDisplays().find((d) => ownNotch(d, process.platform, measuredOf(d)));

/** The taps are read only while an island is in the housing. */
function watchTaps(): void {
  const d = housed();
  const want = on && !asleep && !locked && !offCalibration && tapHelper && d && islands.has(d.id) && tapping ? tapping.sensitivity : null;
  if (want === tapsAt) return;
  tapsAt = want;
  offTaps?.();
  offTaps = want && watchNotchTaps(tapHelper!, { tap: tapped, ready: () => { tapsFelt = true; tellShape(); }, missing: () => tapping?.missing() }, want);
  if (!want && tapsFelt) { tapsFelt = false; tellShape(); }
}

/** What Settings' rows go by: whether a screen here has a housing, and whether taps on it turned out not to be felt. */
export const notchTapsHere = (): { notch: boolean; missing: boolean } => ({ notch: !!tapHelper && !!housed(), missing: notchTapsMissing() });

/** Settings' Calibrate: tells each step and the result. The taps' own helper ends first, and starts again after. */
export function calibrateNotch(tell: (c: NotchCalibration) => void): () => void {
  offCalibration?.();
  if (!tapHelper) { tell({ failed: 'sensors' }); return () => undefined; }
  let stopHelper = (): void => undefined;
  const end = (): void => {
    if (offCalibration !== end) return;
    offCalibration = null;
    stopHelper();
    watchTaps();
  };
  offCalibration = end;
  watchTaps();
  stopHelper = calibrateNotchTaps(tapHelper, (c) => { tell(c); if ('picked' in c || 'failed' in c) end(); });
  return end;
}

/** The housing's page draws where to tap once taps are felt. */
function tellShape(): void {
  const d = housed();
  const win = d && islands.get(d.id)?.win;
  if (win && !win.isDestroyed()) win.webContents.send('appubot:glanceShape', shapeOf(d));
}

const slept = (): void => { asleep = true; watchTaps(); };
const woke = (): void => { asleep = false; watchTaps(); };
const lockedUp = (): void => { locked = true; watchTaps(); };
const unlocked = (): void => { locked = false; watchTaps(); };

/** Measures the housings again when the screens (their sizes or scales) changed since the last time. */
async function measure(): Promise<void> {
  const key = screen.getAllDisplays().map((d) => `${d.id}:${d.scaleFactor}:${d.bounds.width}x${d.bounds.height}`).join(',');
  if (key === measuredFor) return;
  measuredFor = key;
  notches = await measureNotches();
  sync();
}

function changed(): void {
  sync();
  void measure();
}

function registerIpc(): void {
  if (ipcReady) return;
  ipcReady = true;
  // a page starts from its query's guess and asks once it listens: a measure that came back before then is sent again
  ipcMain.on('appubot:glanceShapeAsk', (e) => {
    const island = islandOf(e);
    const d = island && screen.getAllDisplays().find((x) => x.id === island.displayId);
    if (island && d) island.win.webContents.send('appubot:glanceShape', shapeOf(d));
  });
  ipcMain.on('appubot:glanceHit', (e, hit: boolean) => {
    const island = islandOf(e);
    if (!island) return;
    const w = island.win;
    island.hit = !!hit;
    if (hit) w.setIgnoreMouseEvents(false);
    else w.setIgnoreMouseEvents(true, { forward: true });
  });
  ipcMain.on('appubot:glanceActive', (e, active: boolean) => {
    const island = islandOf(e);
    if (!island || island.active === !!active) return;
    island.active = !!active;
    settle(island);
  });
  ipcMain.on('appubot:heyAppuVoiceAsk', (e) => {
    const island = islandOf(e);
    if (island) island.win.webContents.send('appubot:heyAppuVoice', island === voiceIsland());
  });
  ipcMain.on('appubot:heyAppuTalking', (e, talking: boolean) => {
    const island = islandOf(e);
    if (!island || island.talking === !!talking) return;
    island.talking = !!talking;
    settle(island);
  });
  ipcMain.handle('appubot:heyAppuPointer', () => screen.getCursorScreenPoint());
}

/** An island in use or listening is awake and (on a Mac) holds the keyboard; one neither gives it back and may move. */
function settle(island: Island): void {
  const w = island.win;
  if (w.isDestroyed()) return;
  const busy = island.active || island.talking;
  w.webContents.setBackgroundThrottling(!busy);
  // a panel takes the keyboard without bringing AppuBot forward (Escape, a typed answer); elsewhere it never takes it
  // on its own. On Windows the ask box takes it when opened (the open shortcut, a click), and once the panel closes
  // the keyboard goes back to the window the person was in, so Hey Appu's next line lands where they were
  if (process.platform === 'darwin') {
    if (busy && !w.isFocused()) w.focus();
    else if (!busy && w.isFocused()) w.blur();
  } else if (process.platform === 'win32' && !busy && w.isFocused()) {
    w.blur();
  }
  if (!busy && island.moveWaiting) {
    island.moveWaiting = false;
    const d = screen.getAllDisplays().find((x) => x.id === island.displayId);
    if (d) place(island, d);
  }
}

function setOverFullScreen(full: boolean): void {
  if (full === overFullScreen) return;
  overFullScreen = full;
  for (const { win } of islands.values()) {
    if (!win.isDestroyed()) win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: full, skipTransformProcessType: true });
  }
}

/**
 * Tells each page where the pointer is in its window: always on Linux; on a Mac as it moves by the housing, once as it
 * leaves there, and anywhere while the island is in use or takes the clicks. A pointer that rests isn't told again, so
 * a panel closed under it (Escape, a bot opened, another app) stays closed.
 */
function sendPointer(): void {
  const p = screen.getCursorScreenPoint();
  const displays = process.platform === 'darwin' ? screen.getAllDisplays() : [];
  for (const island of islands.values()) {
    const { win, told } = island;
    if (win.isDestroyed() || !win.isVisible()) continue;
    const b = win.getBounds();
    const at = { x: p.x - b.x, y: p.y - b.y };
    if (process.platform === 'darwin') {
      const d = displays.find((x) => x.id === island.displayId);
      if (!d || (told?.x === at.x && told.y === at.y)) continue;
      const near = nearHousing(at, shapeOf(d), SIZE.width);
      if (!near && !told?.near && !island.active && !island.hit) continue;
      island.told = { ...at, near };
    }
    win.webContents.send('appubot:glancePointer', at);
  }
}

function start(): void {
  registerIpc();
  overFullScreen = mainWindow()?.isFullScreen() ?? false;
  offFullScreen = onMainFullScreen(setOverFullScreen);
  if (process.platform === 'darwin') {
    powerMonitor.on('suspend', slept).on('resume', woke);
    powerMonitor.on('lock-screen', lockedUp).on('unlock-screen', unlocked);
  }
  screen.on('display-added', changed);
  screen.on('display-removed', changed);
  screen.on('display-metrics-changed', changed);
  if (process.platform === 'linux' || process.platform === 'darwin') pointerTimer = setInterval(sendPointer, POINTER_MS);
  void measure();
}

function stop(): void {
  if (process.platform === 'darwin') {
    powerMonitor.off('suspend', slept).off('resume', woke);
    powerMonitor.off('lock-screen', lockedUp).off('unlock-screen', unlocked);
    asleep = locked = false;
  }
  screen.off('display-added', changed);
  screen.off('display-removed', changed);
  screen.off('display-metrics-changed', changed);
  if (pointerTimer) { clearInterval(pointerTimer); pointerTimer = null; }
  offFullScreen?.();
  offFullScreen = null;
  for (const { win } of islands.values()) if (!win.isDestroyed()) win.destroy();
  islands.clear();
}

export function applyGlance(glance: boolean, which: Screens | undefined, heyAppu?: { enabled: boolean; seeAppu: boolean }, helper?: string, tap: typeof tapping = null): void {
  tapHelper = helper;
  tapping = tap;
  screens = which ?? 'all';
  const want = glance || !!heyAppu?.enabled;
  const hide = !!heyAppu?.enabled && !heyAppu.seeAppu;
  if (hide !== hidden) {
    hidden = hide;
    for (const { win } of islands.values()) if (!win.isDestroyed()) win.setContentProtection(hidden);
  }
  // the islands' pages are told at creation whether the bots show: a change makes them again
  if (on && want && glance !== bots) { bots = glance; stop(); start(); sync(); return; }
  bots = glance;
  if (want && !on) { on = true; start(); }
  else if (!want && on) { on = false; stop(); watchTaps(); return; }
  sync();
}

/** Hey Appu's open shortcut: the island on the pointer's screen opens with the keyboard in its ask box. */
export function openHeyAppuBox(): boolean {
  if (!on) return false;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const island = islands.get(d.id) ?? [...islands.values()][0];
  if (!island || island.win.isDestroyed()) return false;
  if (voiceDisplay !== island.displayId) { voiceDisplay = island.displayId; sendVoice(); }
  island.win.setIgnoreMouseEvents(false);
  // Windows gives the foreground to the process whose hot key was just pressed, so the island can take the keyboard
  // here; it is raised above other topmost windows first
  if (process.platform === 'win32') island.win.moveTop();
  island.win.focus();
  island.win.webContents.focus();
  island.win.webContents.send('appubot:heyAppuOpen');
  return true;
}

/**
 * Hey Appu's talk key went down: the island on the pointer's screen listens (its page opens the mic) and becomes Hey
 * Appu's voice. On a Mac it takes the keyboard without bringing AppuBot forward, so its page hears the keys come up;
 * elsewhere a press listens until the speech ends or the key comes again.
 */
export function heyAppuTalk(): boolean {
  if (!on) return false;
  const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const island = islands.get(d.id) ?? [...islands.values()][0];
  if (!island || island.win.isDestroyed()) return false;
  if (voiceDisplay !== island.displayId) { voiceDisplay = island.displayId; sendVoice(); }
  if (!island.talking) { island.talking = true; settle(island); }
  island.win.webContents.send('appubot:heyAppuTalk');
  return true;
}
