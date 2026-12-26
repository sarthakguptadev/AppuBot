/**
 * Themes: the whole app's colour in light and in dark (Settings › Appearance › Theme, and a bot's `set_theme`).
 *
 * A theme is five colours for each scheme: the sidebar (`side`), the page (the chat, pages, dialogs), what is raised
 * on it (cards, the composer, menus), the ink (text) and the accent (buttons, links, rings, the chosen thing).
 * Everything else the app draws is made of those: muted text, hairlines, borders, bubbles and fills are the ink at
 * low alpha, soft fills the accent at low alpha, and the link a darker (light) or lighter (dark) accent that reads
 * on the page. `appubot` is the app as tokens.css draws it and adds no CSS.
 *
 * The built-in ones keep the default's lightness steps (the sidebar a step darker than the page, raised white in
 * light and a step lighter in dark) with a little chroma in one hue, and put the colour in the accent.
 */

export interface PaletteScheme {
  side: string;
  page: string;
  raised: string;
  ink: string;
  accent: string;
}

export interface Palette {
  id: string;
  /** its English name (the app translates a built-in one: `appearance.theme.<id>`) */
  name: string;
  light: PaletteScheme;
  dark: PaletteScheme;
}

export const DEFAULT_PALETTE = 'appubot';

export const PALETTES: readonly Palette[] = [
  {
    id: 'appubot', name: 'AppuBot',
    light: { side: '#efeff0', page: '#fdfdfd', raised: '#ffffff', ink: '#1c1c1c', accent: '#ee7944' },
    dark: { side: '#0e0e0e', page: '#121212', raised: '#1f1f1f', ink: '#fcfcfc', accent: '#f58056' },
  },
  {
    id: 'mono', name: 'Mono',
    light: { side: '#ececec', page: '#fcfcfc', raised: '#ffffff', ink: '#141414', accent: '#2e2e2e' },
    dark: { side: '#0b0b0b', page: '#101010', raised: '#1c1c1c', ink: '#f5f5f5', accent: '#9a9a9a' },
  },
  {
    id: 'paper', name: 'Paper',
    light: { side: '#eae5db', page: '#fbf8f1', raised: '#fffdf8', ink: '#29231b', accent: '#2f5fb8' },
    dark: { side: '#12100c', page: '#171410', raised: '#24201a', ink: '#f3ede2', accent: '#7c9fe4' },
  },
  {
    id: 'slate', name: 'Slate',
    light: { side: '#e9eef4', page: '#fafcff', raised: '#ffffff', ink: '#18202b', accent: '#3567e0' },
    dark: { side: '#0a0e14', page: '#0f1217', raised: '#182029', ink: '#eef3fa', accent: '#6e9bff' },
  },
  {
    id: 'ocean', name: 'Ocean',
    light: { side: '#e6eff1', page: '#f9fdfe', raised: '#ffffff', ink: '#132326', accent: '#0f8689' },
    dark: { side: '#081011', page: '#0c1415', raised: '#132225', ink: '#eaf6f7', accent: '#2fb0b0' },
  },
  {
    id: 'moss', name: 'Moss',
    light: { side: '#e9f0ea', page: '#fafdfb', raised: '#ffffff', ink: '#17221a', accent: '#3d8a3d' },
    dark: { side: '#0a100b', page: '#0f140f', raised: '#18221a', ink: '#edf5ee', accent: '#6aae5b' },
  },
  {
    id: 'cocoa', name: 'Cocoa',
    light: { side: '#f3ece7', page: '#fefcf9', raised: '#ffffff', ink: '#2a1f17', accent: '#b2621c' },
    dark: { side: '#120d08', page: '#16110d', raised: '#261d15', ink: '#f7efe7', accent: '#d18f3f' },
  },
  {
    id: 'rose', name: 'Rose',
    light: { side: '#f4ebec', page: '#fffbfb', raised: '#ffffff', ink: '#2a1a1d', accent: '#d23a6a' },
    dark: { side: '#130c0d', page: '#171010', raised: '#281b1c', ink: '#fbeff1', accent: '#ef6a92' },
  },
  {
    id: 'plum', name: 'Plum',
    light: { side: '#f0ebf2', page: '#fdfbfe', raised: '#ffffff', ink: '#231a28', accent: '#7a4bd8' },
    dark: { side: '#100c12', page: '#151015', raised: '#231c26', ink: '#f6f0f8', accent: '#a98af2' },
  },
];

/** Whether `id` names a built-in theme. */
export function isBuiltInPalette(id: unknown): boolean {
  return typeof id === 'string' && PALETTES.some((p) => p.id === id);
}

/** The theme by id among the built-in ones and the person's own; an id neither knows is the default. */
export function paletteOf(id: string | null | undefined, custom: readonly Palette[] = []): Palette {
  return PALETTES.find((p) => p.id === id) ?? custom.find((p) => p.id === id) ?? PALETTES[0]!;
}

/* ---------- colour arithmetic (sRGB hex) ---------- */

const HEX = /^#[0-9a-f]{6}$/i;
type Rgb = [number, number, number];

function rgb(color: string): Rgb {
  const n = parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hex([r, g, b]: Rgb): string {
  return '#' + [r, g, b].map((c) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, '0')).join('');
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(color: string): number {
  const [r, g, b] = rgb(color).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  return hex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/**
 * The accent as text on the page (links, an accent label): the accent itself when it reads there (4.5:1), else the
 * smallest darker (light) or lighter (dark) step of it that does.
 */
export function linkTone(s: PaletteScheme, dark: boolean): string {
  return readableTone(s.accent, s.page, dark) ?? s.ink;
}

/** `color` as text on `ground`: itself when it reads there (4.5:1), else its smallest lighter (dark) or darker (light) step that does. */
function readableTone(color: string, ground: string, dark: boolean): string | null {
  const toward = dark ? '#ffffff' : '#000000';
  for (let i = 0; i <= 20; i += 1) {
    const c = mix(color, toward, i * 0.04);
    if (contrast(c, ground) >= 4.5) return c;
  }
  return null;
}

/** The ink for text on a fill of `color`: white while it reads at 2.5:1 (where the app's own accents sit), else black. */
export function inkOn(color: string): string {
  return contrast(color, '#ffffff') >= 2.5 ? '#ffffff' : '#000000';
}

/**
 * A bot's colour as the accent of its chat: the fill, the ink on it, and the colour as text on the chat's bubbles and
 * cards in light and in dark. One that isn't a hex colour is the neutral grey.
 */
export function botAccent(color: string): { fill: string; ink: string; text: string; textDark: string } {
  const short = /^#[0-9a-f]{3}$/i.test(color) ? '#' + [...color.slice(1)].map((c) => c + c).join('') : color;
  const fill = HEX.test(short) ? short.toLowerCase() : '#8e8e93';
  return {
    fill,
    ink: inkOn(fill),
    text: readableTone(fill, '#efefef', false) ?? '#000000',
    textDark: readableTone(fill, '#1f1f1f', true) ?? '#ffffff',
  };
}

/**
 * The one fill of everything coloured in a bot's chat on the desktop and the web (your bubble, the voice and send buttons,
 * letter badges): its colour a fifth darker than its picture, then darker still, step by step, until white reads on it
 * (3.4:1; a yellow or a very light bot ends up a deep tone of itself). White is always the ink.
 */
export function botFill(color: string): string {
  let fill = mix(botAccent(color).fill, '#000000', 0.2);
  while (contrast(fill, '#ffffff') < 3.4) fill = mix(fill, '#000000', 0.06);
  return fill;
}

/** `botAccent` and `botFill` as the custom properties desktop's `.bot-accent` reads. */
export function botAccentVars(color: string): Record<string, string> {
  const a = botAccent(color);
  return { '--ab-bot': a.fill, '--ab-bot-fill': botFill(color), '--ab-bot-ink': a.ink, '--ab-bot-text': a.text, '--ab-bot-text-dark': a.textDark };
}

/**
 * What keeps a theme from working, a few words each (empty: it works): a colour that isn't #rrggbb, a light scheme
 * that isn't light (or a dark one that isn't dark), text that doesn't read, an accent that doesn't show or that white
 * text doesn't read on, or tones out of order.
 */
export function paletteProblems(p: Pick<Palette, 'light' | 'dark'>): string[] {
  const out: string[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const s = p[scheme];
    const bad = (['side', 'page', 'raised', 'ink', 'accent'] as const).filter((k) => typeof s?.[k] !== 'string' || !HEX.test(s[k]));
    if (bad.length) { out.push(`${scheme}: ${bad.join(', ')} must be #rrggbb`); continue; }
    const page = luminance(s.page);
    if (scheme === 'light' && page < 0.75) out.push('light: page must be a light colour');
    if (scheme === 'dark' && page > 0.05) out.push('dark: page must be a dark colour');
    for (const tone of ['page', 'raised'] as const) {
      const c = contrast(s.ink, s[tone]);
      if (c < 7) out.push(`${scheme}: ink needs more contrast with ${tone} (${c.toFixed(1)}:1, at least 7:1)`);
    }
    if (contrast(s.accent, s.page) < (scheme === 'dark' ? 3 : 2.2)) out.push(`${scheme}: accent barely shows on page`);
    if (contrast(s.accent, '#ffffff') < 2.2) out.push(`${scheme}: accent too light for white text on it`);
    if (luminance(s.side) > page + 0.001) out.push(`${scheme}: side must be a step darker than page, or the same`);
    if (scheme === 'dark' && luminance(s.raised) < page) out.push('dark: raised must be a step lighter than page');
    if (scheme === 'light' && luminance(s.raised) < page - 0.02) out.push('light: raised must be as light as page or lighter');
  }
  return out;
}

/** A scheme's colours as the custom properties tokens.css draws with. */
export function paletteVars(s: PaletteScheme, dark: boolean): Record<string, string> {
  const ink = (pct: number) => `color-mix(in srgb, ${s.ink} ${pct}%, transparent)`;
  const accent = (pct: number) => `color-mix(in srgb, ${s.accent} ${pct}%, transparent)`;
  const link = linkTone(s, dark);
  return {
    '--ab-tone-side': s.side,
    '--ab-tone-page': s.page,
    '--ab-tone-raised': s.raised,
    '--ab-hairline': ink(dark ? 9 : 12),
    '--ab-surface-2': ink(dark ? 5.6 : 5),
    '--ab-surface-3': ink(dark ? 10 : 9),
    '--ab-fg': s.ink,
    '--ab-fg-2': ink(dark ? 78 : 76),
    '--ab-muted': ink(dark ? 58 : 60),
    '--ab-inverse': s.page,
    '--ab-border': ink(dark ? 7.2 : 10),
    '--ab-border-subtle': ink(dark ? 4.6 : 6),
    '--ab-primary': s.ink,
    '--ab-primary-fg': dark ? s.page : s.raised,
    '--ab-accent': s.accent,
    '--ab-accent-strong': dark ? s.accent : link,
    '--ab-accent-soft': accent(dark ? 16 : 13),
    '--ab-link': link,
    '--ab-ring': ink(32),
    '--ab-code-bg': ink(dark ? 2.6 : 4),
    '--ab-user-bubble': ink(dark ? 2.6 : 3),
    '--ab-agent-bubble': ink(dark ? 3.85 : 6),
    ...(dark ? { '--ab-surface-border': ink(4) } : {}),
  };
}

/**
 * A theme as a stylesheet laid over tokens.css: its light colours on <html>, its dark ones on <html class="dark">,
 * both specific enough to win over tokens.css whatever the order. The default adds nothing.
 */
export function paletteCss(p: Palette): string {
  if (p.id === DEFAULT_PALETTE) return '';
  const block = (selector: string, vars: Record<string, string>) =>
    `${selector}{${Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';')}}`;
  return block(':root:root', paletteVars(p.light, false)) + '\n' + block(':root:root.dark', paletteVars(p.dark, true));
}
