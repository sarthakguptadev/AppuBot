import { describe, expect, it } from 'vitest';
import { anchorPoint, anchored, glanceShape, heyAppuKeys, macSystemShortcuts, parseNotches, talkShortcutFor } from './floatingGeometry';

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

describe('heyAppuKeys', () => {
  const ptt = { talk: true, talkShortcut: '' };
  const none = { talkShortcut: '', openShortcut: '' };

  it('takes the first choices push to talk leaves free, talk before open (on a Mac, none that switches input sources)', () => {
    expect(heyAppuKeys(ptt, none, 'darwin')).toMatchObject({ pushToTalk: 'Alt+Space', talk: 'Control+Shift+Space', open: 'Command+Shift+Space' });
    expect(heyAppuKeys(ptt, none, 'win32')).toMatchObject({ pushToTalk: 'Control+Alt+Space', talk: 'Control+Shift+Space', open: 'Alt+Shift+Space' });
  });

  it('keeps a free pick', () => {
    expect(heyAppuKeys(ptt, { talkShortcut: 'Control+Shift+Space', openShortcut: 'Control+Alt+Space' }, 'darwin')).toMatchObject({ talk: 'Control+Shift+Space', open: 'Control+Alt+Space' });
  });

  it('never takes push to talk\'s shortcut while it is on, and may once it is off', () => {
    expect(heyAppuKeys(ptt, { talkShortcut: 'Alt+Space', openShortcut: '' }, 'darwin').talk).toBe('Control+Shift+Space');
    expect(heyAppuKeys({ ...ptt, talk: false }, { talkShortcut: 'Alt+Space', openShortcut: '' }, 'darwin')).toMatchObject({ pushToTalk: null, talk: 'Alt+Space', open: 'Control+Shift+Space' });
  });

  it('never gives talk and open the same shortcut', () => {
    const k = heyAppuKeys(ptt, { talkShortcut: 'Command+Shift+Space', openShortcut: 'Command+Shift+Space' }, 'darwin');
    expect(k.talk).toBe('Command+Shift+Space');
    expect(k.open).toBe('Control+Shift+Space');
  });

  it('never takes a shortcut the system keeps for itself, even one picked', () => {
    const system = ['Control+Shift+Space', 'Control+Alt+Space'];
    expect(heyAppuKeys(ptt, none, 'darwin', system)).toMatchObject({ talk: 'Command+Shift+Space', open: null });
    expect(heyAppuKeys({ ...ptt, talk: false }, { talkShortcut: 'Control+Alt+Space', openShortcut: '' }, 'darwin', system)).toMatchObject({ talk: 'Command+Shift+Space', open: 'Alt+Space' });
  });

  it('turns a shortcut the platform doesn\'t offer into a free one', () => {
    expect(heyAppuKeys(ptt, { talkShortcut: 'Command+Space', openShortcut: 'Alt+Space' }, 'linux')).toMatchObject({ talk: 'Control+Shift+Space', open: 'Alt+Shift+Space' });
  });

  it('fits push to talk, talk and open into a platform\'s three choices', () => {
    const k = heyAppuKeys({ talk: true, talkShortcut: 'Control+Shift+Space' }, { talkShortcut: 'Alt+Shift+Space', openShortcut: '' }, 'win32');
    expect(k).toMatchObject({ talk: 'Alt+Shift+Space', open: 'Control+Alt+Space' });
    expect(new Set([k.pushToTalk, k.talk, k.open]).size).toBe(3);
  });
});

describe('macSystemShortcuts', () => {
  it('reads the Space shortcuts macOS has switched on, as accelerators', () => {
    const json = JSON.stringify({ AppleSymbolicHotKeys: {
      60: { enabled: true, value: { parameters: [32, 49, 262144], type: 'standard' } },
      61: { enabled: true, value: { parameters: [32, 49, 786432], type: 'standard' } },
      64: { enabled: false, value: { parameters: [32, 49, 1048576], type: 'standard' } },
      65: { enabled: 1, value: { parameters: [32, 49, 1572864], type: 'standard' } },
      79: { enabled: true, value: { parameters: [65535, 123, 8650752], type: 'standard' } },
    } });
    expect(macSystemShortcuts(json).sort()).toEqual(['Alt+Command+Space', 'Control+Alt+Space', 'Control+Space']);
  });

  it('reads nothing from what it can\'t parse', () => {
    expect(macSystemShortcuts('not json')).toEqual([]);
    expect(macSystemShortcuts('{}')).toEqual([]);
  });
});
