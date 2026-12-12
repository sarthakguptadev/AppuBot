/**
 * Settings' safety checks: a shorter keep of chat files is asked about first, a removed theme goes back where it was,
 * and a page that stops applying gives way to General (an account page only once the account has been read).
 */
import { describe, expect, it } from 'vitest';
import type { Palette } from '@appubot/theme';
import type { SettingsSection } from '../../lib/store';
import { keepShortens } from './sections/Storage';
import { withThemeBack } from './sections/Appearance';
import { pageGone } from './SettingsView';

describe('a shorter keep of chat files', () => {
  it('is one that keeps fewer days, forever being the longest', () => {
    expect(keepShortens(90, 30)).toBe(true);
    expect(keepShortens(0, 365)).toBe(true);
    expect(keepShortens(30, 90)).toBe(false);
    expect(keepShortens(30, 0)).toBe(false);
    expect(keepShortens(90, 90)).toBe(false);
    expect(keepShortens(0, 0)).toBe(false);
  });
});

describe('a removed theme put back', () => {
  const theme = (id: string) => ({ id, name: id }) as Palette;
  it('goes back to its place', () => {
    expect(withThemeBack([theme('a'), theme('c')], theme('b'), 1).map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('goes last when the list has since shrunk, and is never there twice', () => {
    expect(withThemeBack([], theme('b'), 3).map((p) => p.id)).toEqual(['b']);
    expect(withThemeBack([theme('b')], theme('b'), 0).map((p) => p.id)).toEqual(['b']);
  });
});

describe('a Settings page that stops applying', () => {
  const only = (...ids: SettingsSection[]) => (id: SettingsSection) => ids.includes(id);
  it('gives way once it is hidden', () => {
    expect(pageGone('team', only('general'), true)).toBe(true);
    expect(pageGone('transfer', only('general'), false)).toBe(true);
    expect(pageGone('team', only('general', 'team'), true)).toBe(false);
    expect(pageGone(null, only(), true)).toBe(false);
  });
  it('waits for the account to be read before leaving an account page', () => {
    expect(pageGone('team', only('general'), false)).toBe(false);
    expect(pageGone('billing', only('general'), false)).toBe(false);
  });
});
