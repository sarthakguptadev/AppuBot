import { describe, expect, it } from 'vitest';
import { BUILT_IN_THEMES, CUSTOM_THEMES_MAX, SettingsSchema, type Settings } from '@appubot/protocol';
import { PALETTES, contrast, linkTone, paletteCss, paletteOf, paletteProblems } from '@appubot/theme';
import { deepMerge } from '../util';
import { customThemeId, setTheme } from './themes';

function settings(start: Partial<Settings> = {}) {
  let cur = SettingsSchema.parse(start);
  return {
    get: () => cur,
    update: (patch: Partial<Settings>) => (cur = SettingsSchema.parse(deepMerge(cur, patch))),
  };
}

const sunset = {
  name: 'Sunset',
  light: { side: '#faf3ee', page: '#fffaf6', raised: '#ffffff', ink: '#2b1d16', accent: '#c4511f' },
  dark: { side: '#120c09', page: '#17100c', raised: '#261b15', ink: '#f8eee8', accent: '#e07a4a' },
};

describe('the built-in themes', () => {
  it('are the ones the protocol names, and each works in light and dark', () => {
    expect(PALETTES.map((p) => p.id)).toEqual([...BUILT_IN_THEMES]);
    for (const p of PALETTES) expect(paletteProblems(p), p.id).toEqual([]);
  });

  it('draw the default from tokens.css alone and the others over it, light and dark', () => {
    expect(paletteCss(paletteOf('appubot'))).toBe('');
    const css = paletteCss(paletteOf('ocean'));
    expect(css).toContain(':root:root{--ab-tone-side:#eef7f9;');
    expect(css).toContain(':root:root.dark{--ab-tone-side:#081011;');
    expect(paletteOf('nope').id).toBe('appubot');
  });

  it('make links that read on the page', () => {
    for (const p of PALETTES) {
      expect(contrast(linkTone(p.light, false), p.light.page)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(linkTone(p.dark, true), p.dark.page)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('a bot setting the theme', () => {
  it('switches to a built-in theme by id or name, and sets the mode', () => {
    const s = settings();
    expect(setTheme(s, { theme: 'Paper', mode: 'dark' })).toEqual({ ok: true, theme: 'paper', name: 'Paper', mode: 'dark' });
    expect(s.get().palette).toBe('paper');
    expect(s.get().theme).toBe('dark');
    expect(setTheme(s, { mode: 'light' })).toMatchObject({ theme: 'paper', mode: 'light' });
  });

  it('saves a design under its name and switches to it; the same name replaces it', () => {
    const s = settings();
    expect(setTheme(s, { design: sunset })).toMatchObject({ theme: 'custom-sunset', name: 'Sunset' });
    expect(s.get().customThemes).toHaveLength(1);
    setTheme(s, { design: { ...sunset, light: { ...sunset.light, accent: '#a8401a' } } });
    expect(s.get().customThemes).toEqual([{ id: 'custom-sunset', ...sunset, light: { ...sunset.light, accent: '#a8401a' } }]);
    setTheme(s, { theme: 'slate' });
    expect(setTheme(s, { theme: 'sunset' })).toMatchObject({ theme: 'custom-sunset' });
  });

  it('keeps the newest designs only', () => {
    const s = settings();
    for (let i = 0; i < CUSTOM_THEMES_MAX + 2; i++) setTheme(s, { design: { ...sunset, name: `Sunset ${i}` } });
    const kept = s.get().customThemes ?? [];
    expect(kept).toHaveLength(CUSTOM_THEMES_MAX);
    expect(kept[0]!.name).toBe(`Sunset ${CUSTOM_THEMES_MAX + 1}`);
  });

  it('says what to fix in a design that does not work, and changes nothing', () => {
    const s = settings();
    const grey = { ...sunset, light: { ...sunset.light, ink: '#9a9a9a' }, dark: { ...sunset.dark, page: '#cccccc' } };
    expect(() => setTheme(s, { design: grey })).toThrow(/light: ink needs more contrast with page.*dark: page must be a dark colour/);
    expect(s.get().palette).toBeUndefined();
    expect(s.get().customThemes).toBeUndefined();
  });

  it('names the themes there are when asked for one that does not exist', () => {
    const s = settings();
    setTheme(s, { design: sunset });
    expect(() => setTheme(s, { theme: 'neon' })).toThrow(/No theme "neon". Themes: appubot, mono, .*plum, Sunset/);
    expect(() => setTheme(s, {})).toThrow(/Send a theme, a design or a mode/);
  });

  it('makes ids from names', () => {
    expect(customThemeId('  Late Night Café ')).toBe('custom-late-night-cafe');
    expect(customThemeId('夜')).toBe('custom-theme');
  });
});
