import { describe, expect, it } from 'vitest';
import { closeTabKey, fixedKeys, keysClash, tabKeyLabel, tabStepKey } from './keys';

const press = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods });

describe('the chat tabs\' keys', () => {
  it('close with ⌘W on a Mac and Ctrl+F4 elsewhere, leaving Ctrl+W to the window there', () => {
    expect(closeTabKey(press('w', { metaKey: true }), true)).toBe(true);
    expect(closeTabKey(press('w', { ctrlKey: true }), true)).toBe(false);
    expect(closeTabKey(press('w', { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(closeTabKey(press('w', { ctrlKey: true }), false)).toBe(false);
    expect(closeTabKey(press('F4', { ctrlKey: true }), false)).toBe(true);
  });

  it('step with Control+Tab, back with Shift', () => {
    expect(tabStepKey(press('Tab', { ctrlKey: true }))).toBe(1);
    expect(tabStepKey(press('Tab', { ctrlKey: true, shiftKey: true }))).toBe(-1);
    expect(tabStepKey(press('Tab', { metaKey: true }))).toBeUndefined();
    expect(tabStepKey(press('Tab'))).toBeUndefined();
  });

  it('are written as each system writes them', () => {
    expect(tabKeyLabel(false, true)).toBe('⌃⇥');
    expect(tabKeyLabel(true, true)).toBe('⌃⇧⇥');
    expect(tabKeyLabel(false, false)).toBe('Ctrl+Tab');
    expect(tabKeyLabel(true, false)).toBe('Ctrl+Shift+Tab');
  });

  it('are listed with the fixed keys, so a command can\'t take them', () => {
    expect(fixedKeys(true).find((f) => f.id === 'closeTab')?.keys).toBe('mod+w');
    expect(fixedKeys(false).find((f) => f.id === 'closeTab')?.keys).toBe('mod+f4');
    expect(keysClash('panel', 'mod+tab', false)).toEqual({ fixed: 'nextTab' });
  });

  it('open and close the side panel with ⌥⌘B, which nothing else uses', () => {
    expect(keysClash('panel', 'mod+alt+b', true)).toBeNull();
    expect(keysClash('sidebar', 'mod+alt+b', true)).toEqual({ command: 'panel' });
  });
});
