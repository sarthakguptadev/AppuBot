/**
 * The arithmetic of the windows over other apps (`floating.ts›, `glance.ts›, `talkPanel.ts›), kept free of Electron so
 * it can be tested: where a window goes when its content grows, whether a screen has a notch, and which push-to-talk
 * and Hey Appu shortcuts a platform offers.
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

/** Hey Appu's shortcuts as they apply, the choices offered, and the one push to talk holds (null: push to talk is off). */
export interface HeyAppuKeys { talk: string | null; open: string | null; choices: string[]; pushToTalk: string | null }

/**
 * The order Hey Appu takes free choices in. On a Mac, Control-Option-Space switches input sources and Option-Space is
 * push to talk's, so Hey Appu starts from Control-Shift-Space.
 */
function heyAppuOrder(platform: NodeJS.Platform): string[] {
  const choices = talkShortcutChoices(platform);
  if (platform !== 'darwin') return choices;
  const first = ['Control+Shift+Space', 'Command+Shift+Space'];
  return [...first, ...choices.filter((c) => !first.includes(c))];
}

/**
 * Hey Appu's two shortcuts (`settings.heyAppu.talkShortcut`, `openShortcut`): each is one of push to talk's choices,
 * never the one push to talk holds while it is on, never one the system keeps for itself (`system`, e.g. macOS's input
 * source switching), and never the other. A setting that is empty, not a choice or taken goes to the first free
 * choice in Hey Appu's order, talk before open (null: none is free).
 */
export function heyAppuKeys(
  floating: { talk: boolean; talkShortcut: string },
  heyAppu: { talkShortcut: string; openShortcut: string },
  platform: NodeJS.Platform,
  system: readonly string[] = [],
): HeyAppuKeys {
  const choices = talkShortcutChoices(platform);
  const order = heyAppuOrder(platform);
  const pushToTalk = floating.talk ? talkShortcutFor(floating.talkShortcut, platform) : null;
  const pick = (want: string, taken: (string | null)[]): string | null => {
    const busy = [...taken, ...system];
    return choices.includes(want) && !busy.includes(want) ? want : order.find((c) => !busy.includes(c)) ?? null;
  };
  const talk = pick(heyAppu.talkShortcut, [pushToTalk]);
  const open = pick(heyAppu.openShortcut, [pushToTalk, talk]);
  return { talk, open, choices, pushToTalk };
}

/** macOS's modifier flags in its keyboard shortcuts' settings (com.apple.symbolichotkeys) */
const MAC_MODS: [number, string][] = [[1 << 18, 'Control'], [1 << 19, 'Alt'], [1 << 20, 'Command'], [1 << 17, 'Shift']];
/** Space's key code on a Mac */
const MAC_SPACE = 49;

/**
 * The shortcuts with Space that macOS keeps for itself and has switched on (input sources, Spotlight and the rest), as
 * accelerators, from `defaults export com.apple.symbolichotkeys` read as JSON. macOS takes these before any app sees
 * them, so registering one succeeds and it never fires.
 */
export function macSystemShortcuts(json: string): string[] {
  let all: unknown;
  try { all = (JSON.parse(json) as { AppleSymbolicHotKeys?: unknown }).AppleSymbolicHotKeys; } catch { return []; }
  if (!all || typeof all !== 'object') return [];
  const out = new Set<string>();
  for (const v of Object.values(all as Record<string, unknown>)) {
    const e = v as { enabled?: unknown; value?: { parameters?: unknown } } | null;
    const p = e?.value?.parameters;
    if (!e || (e.enabled !== true && e.enabled !== 1) || !Array.isArray(p) || Number(p[1]) !== MAC_SPACE) continue;
    const flags = Number(p[2]);
    const mods = MAC_MODS.filter(([bit]) => (flags & bit) !== 0).map(([, name]) => name);
    if (mods.length) out.add([...mods, 'Space'].join('+'));
  }
  return [...out];
}
