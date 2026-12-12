/**
 * The arithmetic of the windows over other apps (`floating.ts›, `glance.ts›, `talkPanel.ts›), kept free of Electron so
 * it can be tested: where a window goes when its content grows, whether a screen has a notch, and which push-to-talk
 * shortcuts a platform offers.
 */
export type FloatAnchor = 'top' | 'bottom' | 'left' | 'right';
export interface Rect { x: number; y: number; width: number; height: number }

/** The point an anchor keeps in a rectangle: a side's middle, or the top or bottom edge's centre. */
export function anchorPoint(anchor: FloatAnchor, b: Rect): { x: number; y: number } {
  switch (anchor) {
    case 'top': return { x: b.x + b.width / 2, y: b.y };
    case 'bottom': return { x: b.x + b.width / 2, y: b.y + b.height };
    case 'left': return { x: b.x, y: b.y + b.height / 2 };
    case 'right': return { x: b.x + b.width, y: b.y + b.height / 2 };
  }
}

/** A rectangle of this size with its anchor at `at›. */
export function anchored(anchor: FloatAnchor, at: { x: number; y: number }, width: number, height: number): Rect {
  const r = Math.round;
  switch (anchor) {
    case 'top': return { x: r(at.x - width / 2), y: r(at.y), width, height };
    case 'bottom': return { x: r(at.x - width / 2), y: r(at.y - height), width, height };
    case 'left': return { x: r(at.x), y: r(at.y - height / 2), width, height };
    case 'right': return { x: r(at.x - width), y: r(at.y - height / 2), width, height };
  }
}

/**
 * Where the bots at the top of a screen sit: in a camera housing (its size in pt), and `band`, the height the island
 * takes when it comes out of it (the menu bar's, at least the housing's). `virtual`: the screen has no notch, so the
 * housing is drawn, the size of the Mac's own.
 */
export interface GlanceShape { notchWidth: number; notchHeight: number; band: number; virtual: boolean }
/** a camera housing as AppKit reports it, pt */
export interface NotchSize { width: number; height: number }

/** the housing drawn when no screen has one (a 14 inch MacBook Pro's) */
export const HOUSING_DEFAULT: NotchSize = { width: 185, height: 32 };
/** a notched MacBook's menu bar is 32pt or more; others' about 24 */
const NOTCH_MENU_BAR = 30;
/** the band when nothing says otherwise (a 14 inch MacBook Pro's menu bar) */
const BAND_DEFAULT = 37;

type ScreenInfo = { internal?: boolean; label?: string; bounds: Rect; workArea: Rect };
const menuBarOf = (d: ScreenInfo): number => Math.max(0, d.workArea.y - d.bounds.y);

/**
 * The housing a screen really has: on a Mac's built-in screen, the one AppKit measured (`measured`; null: measured,
 * and it has none). Until that arrives, a notched one's menu bar height says it has one (or, hidden, its panel's
 * name), and the housing is guessed from that height, a little small so the island at rest never shows past it.
 */
export function ownNotch(d: ScreenInfo, platform: NodeJS.Platform, measured?: NotchSize | null): (NotchSize & { band: number }) | null {
  if (platform !== 'darwin' || !d.internal || measured === null) return null;
  const menuBar = menuBarOf(d);
  if (measured) return { ...measured, band: Math.max(menuBar, measured.height) };
  if (menuBar < NOTCH_MENU_BAR && !(menuBar === 0 && /liquid retina/i.test(d.label ?? ''))) return null;
  const band = menuBar || BAND_DEFAULT;
  return { width: Math.max(150, Math.min(260, Math.floor(band * 4.8))), height: Math.floor(band * 0.86), band };
}

/** How the bots at the top of a screen are drawn: in its own housing, else in one drawn the size of `reference`. */
export function glanceShape(d: ScreenInfo, platform: NodeJS.Platform, measured: NotchSize | null | undefined, reference: NotchSize | null): GlanceShape {
  const own = ownNotch(d, platform, measured);
  if (own) return { notchWidth: own.width, notchHeight: own.height, band: own.band, virtual: false };
  const housing = reference ?? HOUSING_DEFAULT;
  return { notchWidth: housing.width, notchHeight: housing.height, band: Math.max(menuBarOf(d), housing.height), virtual: true };
}

/**
 * The housings in what main's AppKit query printed (`[{ id, left, right, top }]`: the right edge of the menu bar strip
 * left of it, the left edge of the one right of it, the screen's top safe area), by display id. A screen whose strips
 * leave no sane gap (none, or wider than 400pt) has no notch.
 */
export function parseNotches(out: string): Map<number, NotchSize | null> {
  const found = new Map<number, NotchSize | null>();
  let list: unknown;
  try { list = JSON.parse(out); } catch { return found; }
  if (!Array.isArray(list)) return found;
  for (const s of list as { id?: unknown; left?: unknown; right?: unknown; top?: unknown }[]) {
    if (typeof s?.id !== 'number') continue;
    const width = Number(s.right) - Number(s.left);
    const height = Number(s.top);
    found.set(s.id, width > 0 && width <= 400 && height > 0 ? { width, height } : null);
  }
  return found;
}

/**
 * Is the island (the bots at the top of the screen) offered on this platform? It is a MacBook-notch feature; drawn on
 * Linux it was a permanent 560x680 see-through always-on-top window per screen, polled every 50 ms for the pointer,
 * which window managers and compositors there handle badly (stalls, clicks lost behind it, a stray second window).
 */
export function glanceSupported(platform: NodeJS.Platform): boolean {
  return platform !== 'linux';
}

/** the push-to-talk shortcuts offered in Settings, by platform; the first is the default */
export function talkShortcutChoices(platform: NodeJS.Platform): string[] {
  return platform === 'darwin'
    ? ['Alt+Space', 'Control+Alt+Space', 'Command+Shift+Space', 'Control+Shift+Space']
    // Alt+Space opens the window menu on Windows and many Linux desktops
    : ['Control+Alt+Space', 'Control+Shift+Space', 'Alt+Shift+Space'];
}

/** the shortcut a setting asks for: one of the platform's choices, else its default */
export function talkShortcutFor(setting: string, platform: NodeJS.Platform): string {
  const choices = talkShortcutChoices(platform);
  return choices.includes(setting) ? setting : choices[0]!;
}
