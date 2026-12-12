import { describe, expect, it } from 'vitest';
import { anchorPoint, anchored, glanceShape, glanceSupported, parseNotches, talkShortcutFor } from './floatingGeometry';

describe('anchored', () => {
  it('keeps the anchor where it was as the content grows', () => {
    const b = { x: 100, y: 0, width: 200, height: 40 };
    for (const a of ['top', 'bottom', 'left', 'right'] as const) {
      const grown = anchored(a, anchorPoint(a, b), 300, 120);
      expect(anchorPoint(a, grown)).toEqual(anchorPoint(a, b));
    }
  });
});

describe('glanceShape', () => {
  const air = { internal: true, label: 'Built-in Retina Display', bounds: { x: 0, y: 0, width: 1470, height: 956 }, workArea: { x: 0, y: 33, width: 1470, height: 846 } };
  const monitor = { internal: false, label: 'VA2209-FHD', bounds: { x: 1470, y: -124, width: 1920, height: 1080 }, workArea: { x: 1470, y: -94, width: 1920, height: 1050 } };
  it('takes the notch AppKit measured', () => {
    expect(glanceShape(air, 'darwin', { width: 179, height: 32 }, null)).toEqual({ notchWidth: 179, notchHeight: 32, band: 33, virtual: false });
  });
  it('guesses a notch a little small from the menu bar until it is measured', () => {
    expect(glanceShape(air, 'darwin', undefined, null)).toEqual({ notchWidth: 158, notchHeight: 28, band: 33, virtual: false });
    const hidden = { ...air, label: 'Built-in Liquid Retina XDR Display', workArea: { ...air.workArea, y: 0 } };
    expect(glanceShape(hidden, 'darwin', undefined, null)).toEqual({ notchWidth: 177, notchHeight: 31, band: 37, virtual: false });
  });
  it('draws the Mac housing on a screen without one', () => {
    expect(glanceShape(monitor, 'darwin', null, { width: 179, height: 32 })).toEqual({ notchWidth: 179, notchHeight: 32, band: 32, virtual: true });
    expect(glanceShape(air, 'darwin', null, null)).toEqual({ notchWidth: 185, notchHeight: 32, band: 33, virtual: true });
    expect(glanceShape({ ...air, workArea: { ...air.workArea, y: 24 } }, 'darwin', undefined, null).virtual).toBe(true);
    expect(glanceShape(air, 'win32', { width: 179, height: 32 }, null)).toEqual({ notchWidth: 185, notchHeight: 32, band: 33, virtual: true });
    expect(glanceShape({ ...monitor, workArea: { ...monitor.workArea, y: -124 } }, 'linux', undefined, null).band).toBe(32);
  });
});

describe('parseNotches', () => {
  it('reads each screen housing, or none', () => {
    const out = JSON.stringify([{ id: 1, left: 645.5, right: 824.5, top: 32 }, { id: 2, left: 0, right: 0, top: 0 }, { id: 3, left: 0, right: 900, top: 32 }]);
    expect(parseNotches(out)).toEqual(new Map([[1, { width: 179, height: 32 }], [2, null], [3, null]]));
  });
  it('reads nothing from output it cannot parse', () => {
    expect(parseNotches('execution error').size).toBe(0);
  });
});

describe('talkShortcutFor', () => {
  it('takes a choice of the platform, else its default', () => {
    expect(talkShortcutFor('', 'darwin')).toBe('Alt+Space');
    expect(talkShortcutFor('Command+Shift+Space', 'darwin')).toBe('Command+Shift+Space');
    expect(talkShortcutFor('Alt+Space', 'win32')).toBe('Control+Alt+Space');
  });
});

describe('glanceSupported', () => {
  it('offers the island on macOS and Windows, never on Linux', () => {
    expect(glanceSupported('darwin')).toBe(true);
    expect(glanceSupported('win32')).toBe(true);
    expect(glanceSupported('linux')).toBe(false);
  });
});
