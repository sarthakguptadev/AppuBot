import { useEffect, useSyncExternalStore } from 'react';
import { CHAT_BACKGROUNDS, DIM_DEFAULT, DIM_MAX, DIM_MIN, setClockStyle, type ChatBackground, type ClockStyle } from '@appubot/chat-core';
import { paletteCss, paletteOf, type Palette } from '@appubot/theme';
import { native } from './native';
import { MAC_WINDOW } from './platform';

/*
 * Device-local appearance preferences (not synced to the gateway):
 *  - window translucency → CSS var --ab-glass-opacity on <html> (20–100%; unset = the theme's default)
 *  - the translucent sidebar (macOS's window only): the rail and the sidebar show the desktop, and the composer floats
 *    over the chat as glass (index.css); off unless turned on ('1' saved), and off while the system's Reduce
 *    transparency is on. Off, and everywhere else, html[data-flat]: the frame is the theme's own tone. The window
 *    behind another → html[data-inactive]: all of the glass opaque, in the same places
 *  - glass opacity: how solid menus and the chat box are (dialogs are solid, like Settings) → --ab-solid-boost (-1…1, tokens.css)
 *  - render math, the send shortcut and the clock style (12/24 hours, chat-core `setClockStyle`)
 *  - the empty chat's animated dithered background (features/chat/DitherBackground.tsx)
 *  - what is behind the chat pane (features/chat/ChatBackground.tsx): nothing (the default), a wallpaper or a picture
 *    of the person's own (lib/chatPicture.ts), how much the page's colour dims it, and whether the picture is dithered
 *  - tooltips (components/ui/Tooltip.tsx): off unless turned on ('1' saved)
 *  - interface sounds (lib/sounds.ts): off unless turned on ('1' saved)
 *  - what a chat shows of the bot's work (features/chat/WorkTrail.tsx): its replies alone, or the work trail above
 *    them too; off unless turned on ('1' saved)
 *  - the theme's colours (packages/theme `palettes.ts`): this computer's setting (`settings.palette`, lib/theme.ts), painted as a
 *    stylesheet over tokens.css and kept here so the next start's first frame has them
 *  - the shape of controls (index.css `.ab-pill`): `round`, pills and circles (the default), or `squircle`, the
 *    rounded squares from before → html[data-shape]
 *  - the theme (themes/messages.css): `messages`, a messaging app's look (the default), or `classic`, AppuBot's
 *    original → html[data-theme]; it works in light and dark, which stay the colour scheme's (settings.theme)
 * useThemeSync (lib/theme.ts) sets data-glass on boot from the platform, all the floating windows need; the main window
 * and the Dashboard's have the frame (data-glass="on") on every platform, which useAppearance sets after it.
 */
const OPACITY_KEY = 'appubot:glass-opacity';
const SIDEBAR_GLASS_KEY = 'appubot:translucent-sidebar';
/** "Reduce transparency" from before the translucent sidebar's switch, which was on unless turned off: forgotten */
const OLD_OFF_KEY = 'appubot:glass-off';
const SOLID_KEY = 'appubot:surface-solid';
const MATH_KEY = 'appubot:math';
const SEND_KEY = 'appubot:send-key';
const CLOCK_KEY = 'appubot:clock';
const ANIMATED_BACKGROUND_KEY = 'appubot:ascii-background';
const TOOLTIPS_KEY = 'appubot:tooltips';
const SOUNDS_KEY = 'appubot:sounds';
const WORK_KEY = 'appubot:chat-work';
const THEME_KEY = 'appubot:app-theme';
/** the Background picker's choice from before themes: moved into `settings.palette` once (lib/theme.ts) */
const BACKGROUND_KEY = 'appubot:background';
const PALETTE_CSS_KEY = 'appubot:palette-css';
const SHAPE_KEY = 'appubot:shape';
const CHAT_BACKGROUND_KEY = 'appubot:chat-background';
const CHAT_BACKGROUND_DIM_KEY = 'appubot:chat-background-dim';
const CHAT_BACKGROUND_DITHER_KEY = 'appubot:chat-background-dither';
/**
 * How buttons, one-line fields, chips, one-line rows (a menu's, Settings' list) and icon tiles are cut: `round` (the
 * default) makes them pills, and circles where they are square; `squircle` keeps the rounded squares they were until
 * 2026-11-17. Cards, menu bodies, multi-line fields and list rows (the sidebar's bots and threads, search results, the
 * side panel's lists, all `rounded-row`) are the same in both.
 */
export type ControlShape = 'round' | 'squircle';
export const DEFAULT_SHAPE: ControlShape = 'round';
/**
 * How the app is drawn. `messages` (the default): a messaging app's chat, warm tones, a faint wallpaper, bubbles with
 * tails and the time inside, the composer as floating pieces. `classic`: the look from before themes.
 */
export type AppTheme = 'messages' | 'classic';
export const APP_THEMES: readonly AppTheme[] = ['messages', 'classic'];
// `classic` until the Messages theme is finished and has its switch in Settings › Appearance (2026-11-13: the work on
// it stopped part-way, with no switch, and the owner hasn't seen it): nobody's app changes its look by itself.
// `?look=messages` shows it in the mocks; make it the default by changing this one line.
export const DEFAULT_THEME: AppTheme = 'classic';
export const GLASS_MIN = 20;
export const GLASS_MAX = 100;
/** The default in tokens.css (both themes): 20%, the most see-through. */
export const GLASS_DEFAULT = 20;

/** Glass opacity's slider: 0 most see-through, 100 solid; 50 is the theme's own. */
export const SOLID_DEFAULT = 50;
/** Enter sends (Shift+Enter breaks the line), or ⌘/Ctrl+Enter sends and Enter breaks it. */
export type SendKey = 'enter' | 'mod-enter';

export interface Appearance {
  opacity: number | null;
  /** the sidebar shows the desktop through the window's glass (macOS); off unless turned on ('1' saved) */
  translucentSidebar: boolean;
  /** menus and the chat box: 0–100, null = the theme's own (50) */
  solid: number | null;
  /** LaTeX in replies as typeset maths (KaTeX; chat-core `normalizeMathDelimiters` keeps prices as text) */
  math: boolean;
  sendKey: SendKey;
  clock: ClockStyle;
  /** the empty chat's animated dithered field; on unless turned off ('0' saved) */
  animatedBackground: boolean;
  /** hover labels on buttons and cut-off text; off unless turned on ('1' saved) */
  tooltips: boolean;
  /** a soft tick on a choice and a low fall on an error toast (lib/sounds.ts); off unless turned on ('1' saved) */
  sounds: boolean;
  /**
   * Chat shows "Everything": the bot's work (calls, thoughts, narration) as a trail above its reply;
   * off ("Answers") unless turned on ('1' saved). This device's choice: `settings.chatView` stays as it is.
   */
  workTrail: boolean;
  theme: AppTheme;
  /** pills and circles, or squircles (Settings › Appearance › Buttons) */
  shape: ControlShape;
  /** behind the chat pane: 'none' unless picked */
  chatBackground: ChatBackground;
  /** how much the page's colour lies over it, DIM_MIN..DIM_MAX */
  chatBackgroundDim: number;
  /** the person's own picture drawn as dots in AppuBot's inks; off unless turned on ('1' saved) */
  chatBackgroundDither: boolean;
}

function read(): Appearance {
  const prefs: Appearance = { opacity: null, translucentSidebar: false, solid: null, math: true, sendKey: 'enter', clock: 'auto', animatedBackground: true, tooltips: false, sounds: false, workTrail: false, theme: DEFAULT_THEME, shape: DEFAULT_SHAPE, chatBackground: 'none', chatBackgroundDim: DIM_DEFAULT, chatBackgroundDither: false };
  try {
    const num = (key: string, min: number, max: number): number | null => {
      const raw = localStorage.getItem(key);
      const n = raw === null ? NaN : Number(raw);
      return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : null;
    };
    prefs.opacity = num(OPACITY_KEY, GLASS_MIN, GLASS_MAX);
    prefs.translucentSidebar = localStorage.getItem(SIDEBAR_GLASS_KEY) === '1';
    localStorage.removeItem(OLD_OFF_KEY);
    prefs.solid = num(SOLID_KEY, 0, 100);
    // on unless turned off ('0' saved)
    prefs.math = localStorage.getItem(MATH_KEY) !== '0';
    prefs.animatedBackground = localStorage.getItem(ANIMATED_BACKGROUND_KEY) !== '0';
    prefs.tooltips = localStorage.getItem(TOOLTIPS_KEY) === '1';
    prefs.sounds = localStorage.getItem(SOUNDS_KEY) === '1';
    prefs.workTrail = localStorage.getItem(WORK_KEY) === '1';
    if (localStorage.getItem(SEND_KEY) === 'mod-enter') prefs.sendKey = 'mod-enter';
    const clock = localStorage.getItem(CLOCK_KEY);
    if (clock === '12h' || clock === '24h') prefs.clock = clock;
    const theme = localStorage.getItem(THEME_KEY);
    if (APP_THEMES.includes(theme as AppTheme)) prefs.theme = theme as AppTheme;
    // the mocks and screenshots: ?look=classic|messages (for this page only, nothing saved)
    const look = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('look');
    if (APP_THEMES.includes(look as AppTheme)) prefs.theme = look as AppTheme;
    if (localStorage.getItem(SHAPE_KEY) === 'squircle') prefs.shape = 'squircle';
    // ?shape=round|squircle: for this page only (the mocks and screenshots)
    const shape = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('shape');
    if (shape === 'round' || shape === 'squircle') prefs.shape = shape;
    // ?work=1|0: the work trail on or off for this page (the mocks and screenshots)
    const work = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('work');
    if (work === '1' || work === '0') prefs.workTrail = work === '1';
    const background = localStorage.getItem(CHAT_BACKGROUND_KEY);
    if (CHAT_BACKGROUNDS.includes(background as ChatBackground)) prefs.chatBackground = background as ChatBackground;
    // ?bg=<a wallpaper>|custom|none: for this page only (the mocks and screenshots)
    const bg = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('bg');
    if (CHAT_BACKGROUNDS.includes(bg as ChatBackground)) prefs.chatBackground = bg as ChatBackground;
    prefs.chatBackgroundDim = num(CHAT_BACKGROUND_DIM_KEY, DIM_MIN, DIM_MAX) ?? DIM_DEFAULT;
    prefs.chatBackgroundDither = localStorage.getItem(CHAT_BACKGROUND_DITHER_KEY) === '1';
  } catch { /* storage unavailable */ }
  return prefs;
}

/** ?palette=<id>: a theme for this page only (the mocks and screenshots) */
const PAGE_PALETTE = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('palette');

/** The theme's stylesheet, last in <head>; none for the default. */
function paintPaletteCss(css: string): void {
  let el = document.getElementById('ab-palette');
  if (!css) { el?.remove(); return; }
  if (!el) { el = document.createElement('style'); el.id = 'ab-palette'; }
  el.textContent = css;
  document.head.appendChild(el);
}

/** Paint this computer's theme (its id and the themes designed here) and keep it for the next start. */
export function applyPalette(id: string | undefined, custom: readonly Palette[]): void {
  const css = paletteCss(paletteOf(PAGE_PALETTE ?? id, custom));
  try { paintPaletteCss(css); } catch { /* no document (tests) */ }
  try { if (css) localStorage.setItem(PALETTE_CSS_KEY, css); else localStorage.removeItem(PALETTE_CSS_KEY); } catch { /* storage unavailable */ }
  paintedPalette += 1;
  listeners.forEach((l) => l());
}
/** counts the themes painted, so what reads the colours once (the dithered background) can read them again */
let paintedPalette = 0;

const OLD_BACKGROUND: Record<string, string> = { slate: 'slate', ocean: 'ocean', moss: 'moss', cocoa: 'cocoa', rose: 'rose', plum: 'plum', indigo: 'slate' };
/** The theme matching the background picked before themes, once (it is forgotten here); null for none. */
export function takeOldBackground(): string | null {
  try {
    const b = localStorage.getItem(BACKGROUND_KEY);
    localStorage.removeItem(BACKGROUND_KEY);
    return b ? OLD_BACKGROUND[b] ?? null : null;
  } catch { return null; }
}

let current = read();
// before the first paint, so the window never shows a frame of the other theme or background
try {
  document.documentElement.dataset.theme = current.theme;
  document.documentElement.dataset.shape = current.shape;
  paintPaletteCss(PAGE_PALETTE ? paletteCss(paletteOf(PAGE_PALETTE)) : localStorage.getItem(PALETTE_CSS_KEY) ?? '');
  // another window (the voice bar) painted a new theme
  window.addEventListener('storage', (e) => { if (e.key === PALETTE_CSS_KEY) paintPaletteCss(e.newValue ?? ''); });
  // the send key changed in the main window: the dock and push to talk send by it too; tooltips turned on or off: every
  // other window (the Dashboard's, the call bar, the dock) follows at once
  window.addEventListener('storage', (e) => {
    if (e.key === SEND_KEY) current = { ...current, sendKey: e.newValue === 'mod-enter' ? 'mod-enter' : 'enter' };
    else if (e.key === TOOLTIPS_KEY) current = { ...current, tooltips: e.newValue === '1' };
    else return;
    listeners.forEach((l) => l());
  });
} catch { /* no document (tests) */ }
const listeners = new Set<() => void>();
/** the system's Reduce transparency (macOS's Accessibility › Display): the sidebar is solid while it is on */
let systemSolid = false;

function apply(): void {
  const html = document.documentElement;
  if (current.opacity === null) html.style.removeProperty('--ab-glass-opacity');
  else html.style.setProperty('--ab-glass-opacity', `${current.opacity}%`);
  if (current.solid === null) html.style.removeProperty('--ab-solid-boost');
  else html.style.setProperty('--ab-solid-boost', String((current.solid - SOLID_DEFAULT) / SOLID_DEFAULT));
  html.dataset.theme = current.theme;
  html.dataset.shape = current.shape;
  setClockStyle(current.clock);
  html.dataset.glass = 'on';
  html.toggleAttribute('data-flat', !(MAC_WINDOW && current.translucentSidebar && !systemSolid));
}

function update(patch: Partial<Appearance>): void {
  current = { ...current, ...patch };
  try {
    if (current.opacity === null) localStorage.removeItem(OPACITY_KEY);
    else localStorage.setItem(OPACITY_KEY, String(current.opacity));
    const keep = (key: string, value: string | null) => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); };
    keep(SIDEBAR_GLASS_KEY, current.translucentSidebar ? '1' : null);
    keep(SOLID_KEY, current.solid === null ? null : String(current.solid));
    keep(MATH_KEY, current.math ? null : '0');
    keep(ANIMATED_BACKGROUND_KEY, current.animatedBackground ? null : '0');
    keep(TOOLTIPS_KEY, current.tooltips ? '1' : null);
    keep(SOUNDS_KEY, current.sounds ? '1' : null);
    keep(WORK_KEY, current.workTrail ? '1' : null);
    keep(SEND_KEY, current.sendKey === 'enter' ? null : current.sendKey);
    keep(CLOCK_KEY, current.clock === 'auto' ? null : current.clock);
    keep(THEME_KEY, current.theme === DEFAULT_THEME ? null : current.theme);
    keep(SHAPE_KEY, current.shape === DEFAULT_SHAPE ? null : current.shape);
    keep(CHAT_BACKGROUND_KEY, current.chatBackground === 'none' ? null : current.chatBackground);
    keep(CHAT_BACKGROUND_DIM_KEY, current.chatBackgroundDim === DIM_DEFAULT ? null : String(current.chatBackgroundDim));
    keep(CHAT_BACKGROUND_DITHER_KEY, current.chatBackgroundDither ? '1' : null);
  } catch { /* storage unavailable */ }
  apply();
  listeners.forEach((l) => l());
}

export const appearance = {
  setOpacity(pct: number): void { update({ opacity: Math.min(GLASS_MAX, Math.max(GLASS_MIN, Math.round(pct))) }); },
  resetOpacity(): void { update({ opacity: null }); },
  setTranslucentSidebar(on: boolean): void { update({ translucentSidebar: on }); },
  setSolid(v: number): void { update({ solid: Math.min(100, Math.max(0, Math.round(v))) }); },
  resetSolid(): void { update({ solid: null }); },
  setMath(on: boolean): void { update({ math: on }); },
  setAnimatedBackground(on: boolean): void { update({ animatedBackground: on }); },
  setTooltips(on: boolean): void { update({ tooltips: on }); },
  setSounds(on: boolean): void { update({ sounds: on }); },
  setWorkTrail(on: boolean): void { update({ workTrail: on }); },
  setSendKey(k: SendKey): void { update({ sendKey: k }); },
  setClock(c: ClockStyle): void { update({ clock: c }); },
  setTheme(theme: AppTheme): void { update({ theme }); },
  setShape(shape: ControlShape): void { update({ shape }); },
  setChatBackground(chatBackground: ChatBackground): void { update({ chatBackground }); },
  setChatBackgroundDim(v: number): void { update({ chatBackgroundDim: Math.min(DIM_MAX, Math.max(DIM_MIN, Math.round(v))) }); },
  setChatBackgroundDither(on: boolean): void { update({ chatBackgroundDither: on }); },
};

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Whether this Enter sends, by the send shortcut (Settings › Appearance); otherwise it breaks the line. */
export function isSendKey(e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }): boolean {
  if (e.key !== 'Enter' || e.shiftKey) return false;
  const mod = e.metaKey || e.ctrlKey;
  return current.sendKey === 'enter' ? !mod : mod;
}

/** A key pressed while an input method is still putting a word together (Windows ones say so only by keyCode 229): it never sends. */
export function isComposingKey(e: { keyCode: number; nativeEvent: { isComposing: boolean } }): boolean {
  return e.nativeEvent.isComposing || e.keyCode === 229;
}

/** The preferences now, outside React (the composer's keys). */
export function appearanceNow(): Appearance { return current; }

/** Current appearance preferences (re-renders on change). */
export function useAppearancePrefs(): Appearance {
  return useSyncExternalStore(subscribe, () => current, () => current);
}

/** Whether the Messages theme is on: the chat draws tails, times in the bubbles and neutral sent bubbles (re-renders on change). */
export function useMessagesTheme(): boolean {
  return useSyncExternalStore(subscribe, () => current.theme === 'messages');
}

/** Changes each time a theme is painted (re-renders then, with its colours in place). */
export function usePaintedPalette(): number {
  return useSyncExternalStore(subscribe, () => paintedPalette, () => paintedPalette);
}

/** Whether tooltips are on (Settings › Appearance; re-renders on change). */
export function useTooltips(): boolean {
  return useSyncExternalStore(subscribe, () => current.tooltips, () => current.tooltips);
}

/** Whether the chat shows the bot's work as a trail above its replies (re-renders on change). */
export function useWorkTrail(): boolean {
  return useSyncExternalStore(subscribe, () => current.workTrail);
}

/** Apply the saved appearance on boot, and again as the system's Reduce transparency changes. Call after useThemeSync() so its data-glass effect runs first. */
export function useAppearance(): void {
  useEffect(() => {
    apply();
    const set = (on: boolean): void => {
      if (on === systemSolid) return;
      systemSolid = on;
      apply();
      listeners.forEach((l) => l());
    };
    const chrome = native().windowChrome;
    let alive = true;
    void chrome.reducedTransparency?.().then((on) => { if (alive) set(on); }).catch(() => undefined);
    const off = chrome.onReducedTransparency?.(set);
    const html = document.documentElement;
    const active = (on: boolean): void => { if (on) delete html.dataset.inactive; else html.dataset.inactive = ''; };
    void chrome.windowActive?.().then((on) => { if (alive) active(on); }).catch(() => undefined);
    const offActive = chrome.onWindowActive?.(active);
    return () => { alive = false; off?.(); offActive?.(); };
  }, []);
}

/** Whether the system's Reduce transparency is on (re-renders on change): the sidebar is solid whatever its switch says. */
export function useSystemSolid(): boolean {
  return useSyncExternalStore(subscribe, () => systemSolid, () => systemSolid);
}

/** Whether something is behind the chat pane (re-renders on change): its own fades and masks give way to it. */
export function useChatBackgroundOn(): boolean {
  return useSyncExternalStore(subscribe, () => current.chatBackground !== 'none', () => current.chatBackground !== 'none');
}
