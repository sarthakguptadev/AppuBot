/**
 * A key or a combination ("Enter", "ctrl+a", "shift+Tab", "cmd+v") as the DevTools protocol's key events. On a Mac
 * the editing shortcuts (select all, copy, cut, paste, undo) also name their command, since a headless page there
 * only does them when told.
 */

export interface KeyEvent {
  key: string;
  code: string;
  keyCode: number;
  text?: string;
  modifiers: number;
  location?: number;
  commands?: string[];
}

const ALT = 1, CTRL = 2, META = 4, SHIFT = 8;

const NAMED: Record<string, { key: string; code: string; keyCode: number; text?: string }> = {
  enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  return: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
  tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  esc: { key: 'Escape', code: 'Escape', keyCode: 27 },
  backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
  delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
  space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  arrowup: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  arrowdown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  arrowleft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  arrowright: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  up: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
  down: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
  left: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  right: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  home: { key: 'Home', code: 'Home', keyCode: 36 },
  end: { key: 'End', code: 'End', keyCode: 35 },
  pageup: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
  pagedown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
};
for (let i = 1; i <= 12; i++) NAMED['f' + i] = { key: 'F' + i, code: 'F' + i, keyCode: 111 + i };

const MOD: Record<string, number> = { alt: ALT, option: ALT, ctrl: CTRL, control: CTRL, cmd: META, command: META, meta: META, super: META, win: META, shift: SHIFT };

const EDIT: Record<string, string> = { a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo' };

/** The key events for `combo`; null when it names no key. */
export function keyEvent(combo: string, platform: NodeJS.Platform = process.platform): KeyEvent | null {
  const parts = combo.split('+').map((p) => p.trim()).filter(Boolean);
  if (!parts.length) return null;
  let modifiers = 0;
  for (const p of parts.slice(0, -1)) {
    const m = MOD[p.toLowerCase()];
    if (m === undefined) return null;
    modifiers |= m;
  }
  const last = parts[parts.length - 1]!;
  const named = NAMED[last.toLowerCase()];
  let ev: KeyEvent;
  if (named) ev = { ...named, modifiers };
  else if ([...last].length === 1) {
    const ch = last;
    const upper = ch.toUpperCase();
    const letter = /[a-z]/i.test(ch);
    const digit = /[0-9]/.test(ch);
    const key = modifiers & SHIFT && letter ? upper : ch;
    ev = {
      key,
      code: letter ? 'Key' + upper : digit ? 'Digit' + ch : '',
      keyCode: letter || digit ? upper.charCodeAt(0) : 0,
      modifiers,
      ...(modifiers & (CTRL | META | ALT) ? {} : { text: key }),
    };
  } else return null;
  const cmd = EDIT[ev.key.toLowerCase()];
  if (cmd && platform === 'darwin' && modifiers & (META | CTRL)) ev.commands = [cmd];
  return ev;
}
