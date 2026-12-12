import { describe, expect, it } from 'vitest';
import { addContextMenu, claimContextMenu, inFocusedField, isEditable, menuPoint, mergeSections, placeAt, takeContextMenu } from './contextMenuEvents';
import type { MenuItems } from './Menu';

const row = (label: string) => ({ label, onSelect: () => {} });
const labels = (items: MenuItems) => items.map((i) => (i === 'separator' ? '—' : i.label));
const event = () => {
  const e = { prevented: false, preventDefault() { e.prevented = true; } };
  return e as unknown as Event & { prevented: boolean };
};

describe('a right-click gathered as it bubbles', () => {
  it('opens each surface’s rows, innermost first, a line between surfaces', () => {
    const e = event();
    addContextMenu(e, [row('Open link'), row('Copy link')]);
    addContextMenu(e, () => [row('Copy reply'), 'separator', row('React')]);
    const got = takeContextMenu(e);
    expect(got.claimed).toBe(false);
    expect(labels(mergeSections(got.sections))).toEqual(['Open link', 'Copy link', '—', 'Copy reply', '—', 'React']);
  });

  it('reads a surface’s rows when the menu opens, once', () => {
    const e = event();
    let reads = 0;
    addContextMenu(e, () => { reads++; return [row('Quote')]; });
    expect(reads).toBe(0);
    takeContextMenu(e);
    expect(reads).toBe(1);
    expect(takeContextMenu(e).sections).toEqual([]);
  });

  it('is taken by a button that opens its own menu, and then nothing else opens', () => {
    const e = event();
    addContextMenu(e, [row('Open')]);
    claimContextMenu(e);
    expect(e.prevented).toBe(true);
    expect(takeContextMenu(e).claimed).toBe(true);
  });

  it('never shows two lines in a row, a line at either end, or a row twice', () => {
    expect(labels(mergeSections([['separator', row('A'), 'separator', 'separator', row('B'), 'separator'], [], [row('B'), row('C')]])))
      .toEqual(['A', '—', 'B', '—', 'C']);
    expect(mergeSections([[], ['separator']])).toEqual([]);
  });
});

describe('where a context menu goes', () => {
  it('sits at the pointer, turned left or up near the window’s edge, 8px from it at least', () => {
    expect(placeAt(100, 100, 220, 200, 1000, 800)).toEqual({ left: 100, top: 100 });
    expect(placeAt(900, 100, 220, 200, 1000, 800)).toEqual({ left: 680, top: 100 });
    expect(placeAt(100, 700, 220, 200, 1000, 800)).toEqual({ left: 100, top: 500 });
    expect(placeAt(100, 150, 220, 790, 1000, 800)).toEqual({ left: 100, top: 8 });
  });

  it('opens under the focused element from the keyboard (no pointer)', () => {
    const rect = { left: 40, top: 100, right: 240, bottom: 134 };
    expect(menuPoint({ clientX: 0, clientY: 0 }, rect)).toEqual({ x: 48, y: 138 });
    expect(menuPoint({ clientX: 60, clientY: 110 }, rect)).toEqual({ x: 60, y: 110 });
  });
});

describe('fields you type in', () => {
  const el = (match: { tagName: string; type?: string } | null) => ({ closest: () => match }) as unknown as EventTarget;
  it('keep the platform’s Cut, Copy and Paste', () => {
    expect(isEditable(el({ tagName: 'TEXTAREA' }))).toBe(true);
    expect(isEditable(el({ tagName: 'INPUT', type: 'text' }))).toBe(true);
    expect(isEditable(el({ tagName: 'DIV' }))).toBe(true);
  });
  it('but a checkbox or a button isn’t one', () => {
    expect(isEditable(el({ tagName: 'INPUT', type: 'checkbox' }))).toBe(false);
    expect(isEditable(el(null))).toBe(false);
    expect(isEditable(null)).toBe(false);
  });
  it('get the platform’s menu only while they have focus', () => {
    const field = { tagName: 'TEXTAREA', contains: (x: unknown) => x === field } as unknown as Element;
    const other = { contains: () => false } as unknown as Element;
    const at = { closest: () => field } as unknown as EventTarget;
    expect(inFocusedField(at, field)).toBe(true);
    expect(inFocusedField(at, other)).toBe(false);
    expect(inFocusedField(at, null)).toBe(false);
    expect(inFocusedField(el(null), field)).toBe(false);
  });
});
