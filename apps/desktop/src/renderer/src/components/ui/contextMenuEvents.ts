/**
 * A right-click's menu, gathered as it bubbles: each surface under the pointer adds its own rows (a link, then the
 * message it sits in, then the chat), innermost first, and the window's ContextMenuHost opens them as one menu at the
 * pointer, a separator between each surface's rows. Nothing is drawn here: this file only keeps what the event
 * collected, so it can be read (and tested) without a window.
 */
import type { MenuItem, MenuItems } from './Menu';

/** a surface's rows, or a function that reads them as the menu opens (a selection, a state that changes) */
export type MenuSource = MenuItems | (() => MenuItems);

interface Gathered { sections: MenuSource[]; claimed: boolean }
const gathered = new WeakMap<Event, Gathered>();

type AnyEvent = Event | { nativeEvent: Event };
const nativeOf = (e: AnyEvent): Event => ('nativeEvent' in e ? e.nativeEvent : e);

function entry(e: AnyEvent): Gathered {
  const ev = nativeOf(e);
  let g = gathered.get(ev);
  if (!g) { g = { sections: [], claimed: false }; gathered.set(ev, g); }
  return g;
}

/** Adds a surface's rows to the right-click under way (call it from the surface's onContextMenu). */
export function addContextMenu(e: AnyEvent, items: MenuSource): void {
  entry(e).sections.push(items);
}

/** An onContextMenu handler that adds `items` to the right-click's menu. */
export function contextMenu(items: MenuSource): (e: AnyEvent) => void {
  return (e) => addContextMenu(e, items);
}

/** This right-click is taken (a button opened its own menu): no menu opens at the pointer, nor the platform's. */
export function claimContextMenu(e: AnyEvent): void {
  entry(e).claimed = true;
  nativeOf(e).preventDefault();
}

/** What the right-click gathered: whether a surface took it, and each surface's rows, innermost first. */
export function takeContextMenu(e: Event): { claimed: boolean; sections: MenuItems[] } {
  const g = gathered.get(e);
  gathered.delete(e);
  if (!g) return { claimed: false, sections: [] };
  return { claimed: g.claimed, sections: g.sections.map((s) => (typeof s === 'function' ? s() : s)) };
}

/**
 * The surfaces' rows as one menu: innermost first, a separator between surfaces, never two in a row nor one at
 * either end, and a row whose label an inner surface already gave left out (a link's Copy link and its message's).
 */
export function mergeSections(sections: readonly MenuItems[]): MenuItems {
  const seen = new Set<string>();
  const out: MenuItems = [];
  for (const section of sections) {
    let started = false;
    for (const it of section) {
      if (it === 'separator') { if (started) out.push('separator'); continue; }
      if (seen.has(it.label)) continue;
      seen.add(it.label);
      if (!started && out.length) out.push('separator');
      started = true;
      out.push(it);
    }
    while (out[out.length - 1] === 'separator') out.pop();
  }
  return out.filter((it, i) => it !== 'separator' || (i > 0 && out[i - 1] !== 'separator'));
}

/** A menu's rows with its lines tidied: none at either end, never two in a row. */
export function tidy(items: MenuItems): MenuItems {
  const out: MenuItems = [];
  for (const it of items) if (it !== 'separator' || (out.length && out[out.length - 1] !== 'separator')) out.push(it);
  while (out[out.length - 1] === 'separator') out.pop();
  return out;
}

const FIELD = 'input, textarea, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';

/** A field you type in: it keeps the platform's own Cut, Copy and Paste (main/electron/editMenu.ts). */
export function isEditable(target: EventTarget | null): boolean {
  const el = target as (Element & { isContentEditable?: boolean }) | null;
  if (!el || typeof el.closest !== 'function') return false;
  const field = el.closest(FIELD);
  if (!field) return false;
  if (field.tagName === 'INPUT') {
    const type = (field as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'submit', 'reset', 'image'].includes(type);
  }
  return true;
}

/**
 * A right-click in the field being typed in (`active`, the focused element, is the field or inside it): it gets the
 * platform's Cut, Copy and Paste, where a right-click on the same field without focus opens what it sits on's menu.
 */
export function inFocusedField(target: EventTarget | null, active: Element | null = typeof document === 'undefined' ? null : document.activeElement): boolean {
  if (!active || !isEditable(target)) return false;
  const field = (target as Element).closest(FIELD);
  return !!field && (field === active || field.contains(active));
}

/**
 * Where a menu opened at (x, y) goes: its corner at the point, turned left or up where it would leave the window, and
 * never closer than 8px to an edge.
 */
export function placeAt(x: number, y: number, w: number, h: number, vw: number, vh: number): { top: number; left: number } {
  const left = x + w > vw - 8 ? Math.max(8, x - w) : x;
  const top = y + h > vh - 8 ? Math.max(8, Math.min(y - h, vh - h - 8)) : y;
  return { top, left };
}

/** A keyboard's context menu (Shift+F10, the menu key) has no pointer: it opens under the focused element. */
export function menuPoint(e: { clientX: number; clientY: number }, rect: { left: number; bottom: number; top: number; right: number } | null): { x: number; y: number } {
  const inside = rect && e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
  if (rect && (!inside || (e.clientX === 0 && e.clientY === 0))) return { x: rect.left + 8, y: rect.bottom + 4 };
  return { x: e.clientX, y: e.clientY };
}

export type { MenuItem };
