/**
 * The window's shortcuts that can be changed (Settings › Keyboard): each command's keys, its default unless this device
 * set others (kept in localStorage, so per device), how keys are written ("⇧⌘E", "Ctrl+Shift+E") and whether a key
 * press is them. The fixed shortcuts are listed beside them, for the page and to catch a clash.
 */
import { useSyncExternalStore } from 'react';
import { IS_MAC } from './platform';

/** keys as `mod+shift+e`: mod is ⌘ on macOS and Ctrl elsewhere (either works, as before) */
export interface Chord { mod: boolean; alt: boolean; shift: boolean; key: string }

export type KeyCommand = 'search' | 'newBot' | 'sidebar' | 'panel' | 'composer' | 'settings' | 'keyboard';

export const KEY_COMMANDS: readonly { id: KeyCommand; keys: string }[] = [
  { id: 'search', keys: 'mod+k' },
  { id: 'newBot', keys: 'mod+shift+e' },
  { id: 'sidebar', keys: 'mod+b' },
  { id: 'panel', keys: 'mod+alt+b' },
  { id: 'composer', keys: 'shift+escape' },
  { id: 'settings', keys: 'mod+,' },
  { id: 'keyboard', keys: 'mod+/' },
];

export type FixedKey = 'back' | 'forward' | 'prevChat' | 'nextChat' | 'closeTab' | 'nextTab' | 'prevTab' | 'jumpToBot' | 'zoomIn' | 'zoomOut' | 'actualSize' | 'quit';

/**
 * the shortcuts that can't be changed, as the page lists them (Jump to bot stands for ⌘1…⌘9). The chat's tabs close with
 * ⌘W on a Mac and Ctrl+F4 elsewhere, where Ctrl+W hides the window; they step with Control+Tab on every system (on a
 * Mac that's ⌃, not ⌘: `tabKeyLabel`).
 */
export function fixedKeys(mac = IS_MAC): { id: FixedKey; keys: string }[] {
  return [
    { id: 'back', keys: mac ? 'mod+[' : 'alt+arrowleft' },
    { id: 'forward', keys: mac ? 'mod+]' : 'alt+arrowright' },
    { id: 'prevChat', keys: 'alt+shift+arrowup' },
    { id: 'nextChat', keys: 'alt+shift+arrowdown' },
    { id: 'closeTab', keys: mac ? 'mod+w' : 'mod+f4' },
    { id: 'nextTab', keys: 'mod+tab' },
    { id: 'prevTab', keys: 'mod+shift+tab' },
    { id: 'jumpToBot', keys: 'mod+1' },
    { id: 'zoomIn', keys: 'mod+=' },
    { id: 'zoomOut', keys: 'mod+-' },
    { id: 'actualSize', keys: 'mod+0' },
    { id: 'quit', keys: 'mod+q' },
  ];
}

/** Control+Tab and Control+Shift+Tab as written: ⌃⇥ and ⌃⇧⇥ on a Mac (the Chord's mod there is ⌘) */
export function tabKeyLabel(back: boolean, mac = IS_MAC): string {
  return mac ? (back ? '⌃⇧⇥' : '⌃⇥') : chordLabel(back ? 'mod+shift+tab' : 'mod+tab', false);
}

/** Control+Tab (Shift: back) steps through the chat's tabs */
export function tabStepKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): -1 | 1 | undefined {
  if (e.key !== 'Tab' || !e.ctrlKey || e.metaKey || e.altKey) return undefined;
  return e.shiftKey ? -1 : 1;
}

/** ⌘W on a Mac, Ctrl+F4 elsewhere: close the chat's tab on screen */
export function closeTabKey(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac = IS_MAC): boolean {
  if (e.altKey || e.shiftKey) return false;
  return mac ? e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 'w' : e.ctrlKey && !e.metaKey && e.key === 'F4';
}

/** keys taken by the system or the text fields (copy, paste, undo…), with no row of their own */
const TAKEN = ['mod+c', 'mod+v', 'mod+x', 'mod+z', 'mod+shift+z', 'mod+a', 'mod+w', 'mod+h', 'mod+m', 'mod+o', 'escape', 'enter', 'shift+enter', 'tab', 'shift+tab'];

export function parseChord(s: string): Chord {
  const parts = s.split('+');
  // the key itself may be "+" written as the last, empty part (never stored: "=" stands for it)
  const key = parts.pop() || '+';
  return { mod: parts.includes('mod'), alt: parts.includes('alt'), shift: parts.includes('shift'), key };
}

export function chordString(c: Chord): string {
  return [c.mod && 'mod', c.alt && 'alt', c.shift && 'shift', c.key].filter(Boolean).join('+');
}

const CODE_KEYS: Record<string, string> = {
  Slash: '/', Comma: ',', Period: '.', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Backquote: '`', Minus: '-', Equal: '=', Backslash: '\\',
};

/** The key a press names, the same whatever Shift or Option turn it into ("E", "?" → "e", "/"). */
export function pressedKey(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey'>): string {
  if (e.shiftKey || e.altKey) {
    if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
    if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
    if (CODE_KEYS[e.code]) return CODE_KEYS[e.code]!;
  }
  return e.key.toLowerCase();
}

const MODIFIERS = new Set(['meta', 'control', 'shift', 'alt', 'os', 'capslock', 'fn', 'altgraph']);

/** The keys of a press, or null while only modifiers are down. */
export function chordOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>): Chord | null {
  const key = pressedKey(e);
  if (MODIFIERS.has(key) || key === 'dead' || key === 'unidentified') return null;
  return { mod: e.metaKey || e.ctrlKey, alt: e.altKey, shift: e.shiftKey, key };
}

/** Keys that can be a shortcut: with ⌘/Ctrl or Option, or Shift on a key that types nothing, or a function key. */
export function usableChord(c: Chord): boolean {
  if (/^f([1-9]|1[0-9])$/.test(c.key)) return true;
  if (c.mod || c.alt) return true;
  return c.shift && c.key.length > 1 && c.key !== 'tab' && c.key !== 'enter';
}

export function chordMatches(e: Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'altKey' | 'metaKey' | 'ctrlKey'>, c: Chord): boolean {
  const p = chordOf(e);
  return !!p && p.mod === c.mod && p.alt === c.alt && p.shift === c.shift && p.key === c.key;
}

const KEY_NAMES: Record<string, [mac: string, other: string]> = {
  arrowup: ['↑', '↑'], arrowdown: ['↓', '↓'], arrowleft: ['←', '←'], arrowright: ['→', '→'], escape: ['Esc', 'Esc'], enter: ['↩', 'Enter'],
  ' ': ['Space', 'Space'], backspace: ['⌫', 'Backspace'], delete: ['⌦', 'Delete'], tab: ['⇥', 'Tab'], pageup: ['PgUp', 'PgUp'], pagedown: ['PgDn', 'PgDn'], home: ['Home', 'Home'], end: ['End', 'End'],
};

/** Keys as they are written: ⌥⇧⌘E on macOS, Ctrl+Alt+Shift+E elsewhere. */
export function chordLabel(c: Chord | string, mac = IS_MAC): string {
  const k = typeof c === 'string' ? parseChord(c) : c;
  const name = KEY_NAMES[k.key]?.[mac ? 0 : 1] ?? (k.key.length === 1 ? k.key.toUpperCase() : k.key.charAt(0).toUpperCase() + k.key.slice(1));
  if (mac) return `${k.alt ? '⌥' : ''}${k.shift ? '⇧' : ''}${k.mod ? '⌘' : ''}${name}`;
  return [k.mod && 'Ctrl', k.alt && 'Alt', k.shift && 'Shift', name].filter(Boolean).join('+');
}

const STORE = 'appubot:keys';
type Bindings = Partial<Record<KeyCommand, string>>;
let saved: Bindings | null = null;
const listeners = new Set<() => void>();

function read(): Bindings {
  if (saved) return saved;
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '{}') as unknown;
    saved = v && typeof v === 'object' ? (v as Bindings) : {};
  } catch {
    saved = {};
  }
  return saved;
}

/** A command's keys on this device (its default unless changed). */
export function commandKeys(id: KeyCommand): string {
  const own = read()[id];
  return own && usableChord(parseChord(own)) ? own : KEY_COMMANDS.find((c) => c.id === id)!.keys;
}

export function commandChord(id: KeyCommand): Chord { return parseChord(commandKeys(id)); }

/** A command's keys as written, for tooltips and menus. */
export function commandLabel(id: KeyCommand): string { return chordLabel(commandKeys(id)); }

/** Keeps new keys for a command (null: back to its default). */
export function setCommandKeys(id: KeyCommand, keys: string | null): void {
  const next = { ...read() };
  if (keys === null || keys === KEY_COMMANDS.find((c) => c.id === id)!.keys) delete next[id]; else next[id] = keys;
  saved = next;
  try { localStorage.setItem(STORE, JSON.stringify(next)); } catch { /* kept for this run */ }
  for (const fn of listeners) fn();
}

/**
 * What already uses these keys, other than `id`: another command, a fixed shortcut (⌘1…⌘9 all count as one),
 * or the system's own (`taken`). Null when they're free.
 */
export function keysClash(id: KeyCommand, keys: string, mac = IS_MAC): { command: KeyCommand } | { fixed: FixedKey } | { taken: true } | null {
  const other = KEY_COMMANDS.find((c) => c.id !== id && commandKeys(c.id) === keys);
  if (other) return { command: other.id };
  const c = parseChord(keys);
  const fixed = fixedKeys(mac).find((f) => f.keys === keys || (f.id === 'jumpToBot' && c.mod && !c.alt && !c.shift && /^[1-9]$/.test(c.key)));
  if (fixed) return { fixed: fixed.id };
  return TAKEN.includes(keys) ? { taken: true } : null;
}

/** Re-renders when this device's keys change. */
export function useCommandKeys(): Bindings {
  return useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, read);
}

/** for tests: forget what was read */
export function resetKeysForTest(): void { saved = null; }
