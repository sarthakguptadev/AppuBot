import { describe, expect, it } from 'vitest';
import { shortcutLabel } from './shortcut';

describe('shortcutLabel', () => {
  it('writes macOS shortcuts with its symbols, modifiers in its order', () => {
    expect(shortcutLabel('Alt+Space', 'darwin')).toBe('⌥ Space');
    expect(shortcutLabel('Command+Shift+Space', 'darwin')).toBe('⇧⌘ Space');
    expect(shortcutLabel('Control+Alt+Space', 'darwin')).toBe('⌃⌥ Space');
  });
  it('writes the others with names and +', () => {
    expect(shortcutLabel('Control+Alt+Space', 'win32')).toBe('Ctrl+Alt+Space');
    expect(shortcutLabel('Alt+Shift+Space', 'linux')).toBe('Alt+Shift+Space');
  });
  it("names the space bar in the interface's language", () => {
    expect(shortcutLabel('Control+Shift+Space', 'win32', 'Leertaste')).toBe('Ctrl+Shift+Leertaste');
  });
});
