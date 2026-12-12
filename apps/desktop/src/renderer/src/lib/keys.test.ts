import { beforeEach, describe, expect, it } from 'vitest';
import { chordLabel, chordMatches, chordOf, commandKeys, commandLabel, keysClash, parseChord, chordString, resetKeysForTest, setCommandKeys, usableChord } from './keys';

const store = new Map<string, string>();
Object.assign(globalThis, { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) } });

const press = (key: string, code: string, m: { meta?: boolean; ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) =>
  ({ key, code, metaKey: !!m.meta, ctrlKey: !!m.ctrl, shiftKey: !!m.shift, altKey: !!m.alt });

beforeEach(() => { store.clear(); resetKeysForTest(); });

describe('keys', () => {
  it('reads and writes keys', () => {
    expect(parseChord('mod+shift+e')).toEqual({ mod: true, alt: false, shift: true, key: 'e' });
    expect(chordString(parseChord('alt+shift+arrowup'))).toBe('alt+shift+arrowup');
    expect(parseChord('mod+,').key).toBe(',');
  });

  it('names the key a press is, whatever Shift or Option make of it', () => {
    expect(chordOf(press('E', 'KeyE', { meta: true, shift: true }))).toEqual({ mod: true, alt: false, shift: true, key: 'e' });
    expect(chordOf(press('?', 'Slash', { meta: true, shift: true }))?.key).toBe('/');
    expect(chordOf(press('∑', 'KeyW', { alt: true }))?.key).toBe('w');
    expect(chordOf(press('Meta', 'MetaLeft', { meta: true }))).toBeNull();
    expect(chordOf(press('Escape', 'Escape', { shift: true }))).toEqual({ mod: false, alt: false, shift: true, key: 'escape' });
  });

  it('takes only keys that cannot be typing', () => {
    expect(usableChord(parseChord('mod+k'))).toBe(true);
    expect(usableChord(parseChord('alt+k'))).toBe(true);
    expect(usableChord(parseChord('shift+escape'))).toBe(true);
    expect(usableChord(parseChord('f5'))).toBe(true);
    expect(usableChord(parseChord('k'))).toBe(false);
    expect(usableChord(parseChord('shift+k'))).toBe(false);
    expect(usableChord(parseChord('shift+enter'))).toBe(false);
  });

  it('writes keys the way each system does', () => {
    expect(chordLabel('mod+shift+e', true)).toBe('⇧⌘E');
    expect(chordLabel('mod+shift+e', false)).toBe('Ctrl+Shift+E');
    expect(chordLabel('alt+shift+arrowup', true)).toBe('⌥⇧↑');
    expect(chordLabel('shift+escape', false)).toBe('Shift+Esc');
    expect(chordLabel('mod+,', true)).toBe('⌘,');
  });

  it('keeps a changed command on this device, and goes back to the default', () => {
    expect(commandKeys('search')).toBe('mod+k');
    setCommandKeys('search', 'mod+shift+f');
    expect(commandKeys('search')).toBe('mod+shift+f');
    expect(JSON.parse(store.get('appubot:keys')!)).toEqual({ search: 'mod+shift+f' });
    resetKeysForTest();
    expect(commandKeys('search')).toBe('mod+shift+f');
    expect(commandLabel('search')).toMatch(/F$/);
    setCommandKeys('search', null);
    expect(commandKeys('search')).toBe('mod+k');
    expect(JSON.parse(store.get('appubot:keys')!)).toEqual({});
  });

  it('ignores stored keys that could not work', () => {
    store.set('appubot:keys', JSON.stringify({ sidebar: 'b' }));
    expect(commandKeys('sidebar')).toBe('mod+b');
    store.set('appubot:keys', 'not json');
    resetKeysForTest();
    expect(commandKeys('sidebar')).toBe('mod+b');
  });

  it('matches a press against keys, ⌘ or Ctrl alike', () => {
    expect(chordMatches(press('k', 'KeyK', { meta: true }), parseChord('mod+k'))).toBe(true);
    expect(chordMatches(press('k', 'KeyK', { ctrl: true }), parseChord('mod+k'))).toBe(true);
    expect(chordMatches(press('K', 'KeyK', { meta: true, shift: true }), parseChord('mod+k'))).toBe(false);
  });

  it('finds what already uses keys', () => {
    expect(keysClash('search', 'mod+b')).toEqual({ command: 'sidebar' });
    expect(keysClash('search', 'mod+7')).toEqual({ fixed: 'jumpToBot' });
    expect(keysClash('search', 'mod+[', true)).toEqual({ fixed: 'back' });
    expect(keysClash('search', 'mod+[', false)).toBeNull();
    expect(keysClash('search', 'mod+c')).toEqual({ taken: true });
    expect(keysClash('search', 'mod+k')).toBeNull();
    expect(keysClash('search', 'mod+shift+f')).toBeNull();
  });
});
