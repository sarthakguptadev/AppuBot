/**
 * A bot changing the app's look on this computer (`set_theme` → `agent.setTheme`): a theme by id or name, a new
 * design saved under its name and switched to, and/or the colour scheme. The window repaints from `settings.updated`.
 */
import { CUSTOM_THEMES_MAX, type CustomTheme, type MethodParams, type MethodResult } from '@appubot/protocol';
import { PALETTES, paletteOf, paletteProblems } from '@appubot/theme';
import { RpcError } from '../util';
import type { SettingsService } from './settings';

/** A designed theme's id from its name: `custom-` and the name's letters and digits. */
export function customThemeId(name: string): string {
  const slug = name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `custom-${slug || 'theme'}`;
}

export function setTheme(settings: Pick<SettingsService, 'get' | 'update'>, p: MethodParams<'agent.setTheme'>): MethodResult<'agent.setTheme'> {
  const now = settings.get();
  let custom: CustomTheme[] = now.customThemes ?? [];
  let palette = now.palette;
  if (p.design) {
    const problems = paletteProblems(p.design);
    if (problems.length) throw new RpcError('invalid_params', `The design doesn't work yet: ${problems.join('; ')}.`);
    const name = p.design.name.trim();
    const id = customThemeId(name);
    custom = [{ id, name, light: p.design.light, dark: p.design.dark }, ...custom.filter((c) => c.id !== id)].slice(0, CUSTOM_THEMES_MAX);
    palette = id;
  } else if (p.theme) {
    const want = p.theme.trim().toLowerCase();
    const found = [...PALETTES, ...custom].find((t) => t.id === want || t.name.toLowerCase() === want);
    if (!found) {
      const names = [...PALETTES.map((t) => t.id), ...custom.map((t) => t.name)].join(', ');
      throw new RpcError('invalid_params', `No theme "${p.theme}". Themes: ${names}. Or send a design.`);
    }
    palette = found.id;
  } else if (!p.mode) {
    throw new RpcError('invalid_params', 'Send a theme, a design or a mode.');
  }
  const next = settings.update({ palette, customThemes: custom, ...(p.mode ? { theme: p.mode } : {}) });
  const chosen = paletteOf(next.palette, next.customThemes);
  return { ok: true, theme: chosen.id, name: chosen.name, mode: next.theme };
}
