/**
 * Dragging a row of the sidebar's bot list up or down. A press becomes a drag once the pointer has moved a few pixels
 * (a click stays a click); the row then lifts and follows the pointer, and the rows it passes slide aside to open a
 * well where it will land. Letting go drops it there, Escape puts it back, and the click a drag ends with opens
 * nothing. ⌥↑ and ⌥↓ move the focused row one place.
 */
import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from 'react';

/** how far the pointer moves before a press is a drag */
export const DRAG_SLOP = 5;
/** the band at the list's top and bottom edge that scrolls it while dragging, and how far it scrolls per move */
const EDGE = 28;
const EDGE_STEP = 10;

/**
 * Where a row lands: the slot before the first row whose middle is below `y`, else after the last (`mids.length`).
 * `mids`: each row's middle, top to bottom, in the list's own coordinates.
 */
export function dropSlot(mids: readonly number[], y: number): number {
  let i = 0;
  while (i < mids.length && y > mids[i]!) i++;
  return i;
}

/** A slot that moves the row at `from` somewhere else (its own two edges leave it where it is). */
export const movesRow = (from: number, slot: number): boolean => slot !== from && slot !== from + 1;

/** The keyboard's move: ⌥↑ one place up, ⌥↓ one place down, as a slot; null for any other key, or past an end. */
export function keySlot(e: Pick<KeyboardEvent, 'key' | 'altKey' | 'metaKey' | 'ctrlKey' | 'shiftKey'>, from: number, count: number): number | null {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey) return null;
  if (e.key === 'ArrowUp') return from > 0 ? from - 1 : null;
  if (e.key === 'ArrowDown') return from < count - 1 ? from + 2 : null;
  return null;
}

/**
 * How far row \`i\` slides aside while the row at \`from\` is held over slot \`slot\`: by \`step\` (the held row's height and
 * the gap after it) up or down, to open the gap it will land in; the held row itself, and rows it hasn't passed, stay.
 */
export function slideOf(i: number, from: number, slot: number, step: number): number {
  if (i === from) return 0;
  if (from < slot && i > from && i < slot) return -step;
  if (slot <= from && i >= slot && i < from) return step;
  return 0;
}

/**
 * the drag going on: the row's index, where it would land, how far it has moved, the step rows slide by, and the
 * landing place the gap shows (its top in the list, and the held row's height)
 */
export interface RowDragState { from: number; slot: number; dy: number; step: number; at: number; height: number }

/** The top of the place a held row lands in, from the rows' tops and heights at rest (in the list's coordinates). */
export function landingTop(rows: readonly { top: number; height: number }[], from: number, slot: number): number {
  const own = rows[from]!;
  if (!movesRow(from, slot)) return own.top;
  if (slot < from) return rows[slot]!.top;
  const passed = rows[slot - 1]!;
  return passed.top + passed.height - own.height;
}

interface Press {
  index: number; pointerId: number; x: number; y: number;
  /** the press area, which holds the pointer while dragging; the row's \`<li>\`, its list and every row */
  handle: HTMLElement; row: HTMLElement; list: HTMLElement; rows: HTMLElement[];
  /** the list's top when the press began, so the pointer's place in the list survives a scroll */
  startTop: number;
  dragging: boolean;
}

/**
 * The list's drag. `rows()` returns the draggable rows' elements (`<li>`s of a positioned list, top to bottom), whose
 * offsets place them. `onDrop(from, to)`: the row at `from` goes to slot `to`.
 */
export function useRowDrag(opts: { rows: () => HTMLElement[]; onDrop: (from: number, to: number) => void }) {
  const [drag, setDragState] = useState<RowDragState | null>(null);
  const press = useRef<Press | null>(null);
  const shown = useRef<RowDragState | null>(null);
  const latest = useRef(opts);
  latest.current = opts;

  // made once: the window's Escape listener is removed by the same function that added it
  const [{ end, onEscape, setDrag }] = useState(() => {
    const setDrag = (d: RowDragState | null) => { shown.current = d; setDragState(d); };
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      end(false);
    };
    const end = (drop: boolean) => {
      const p = press.current;
      press.current = null;
      if (!p?.dragging) return;
      try { p.handle.releasePointerCapture(p.pointerId); } catch { /* already released */ }
      window.removeEventListener('keydown', onEscape, true);
      // the click this press ends with opens nothing
      const swallow = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      const d = shown.current;
      setDrag(null);
      if (drop && d && movesRow(d.from, d.slot)) latest.current.onDrop(d.from, d.slot);
    };
    return { end, onEscape, setDrag };
  });
  useEffect(() => () => end(false), [end]);

  const move = (e: PointerEvent<HTMLElement>) => {
    const p = press.current;
    if (!p || e.pointerId !== p.pointerId) return;
    if (!p.dragging) {
      if (Math.abs(e.clientY - p.y) < DRAG_SLOP && Math.abs(e.clientX - p.x) < DRAG_SLOP) return;
      if (p.rows.length < 2) { press.current = null; return; }
      p.dragging = true;
      try { p.handle.setPointerCapture(p.pointerId); } catch { /* the press already ended */ }
      window.addEventListener('keydown', onEscape, true);
    }
    e.preventDefault();
    // the list scrolls under a row held at its edge
    const scroller = p.list.closest<HTMLElement>('[data-drag-scroll]');
    if (scroller) {
      const box = scroller.getBoundingClientRect();
      if (e.clientY < box.top + EDGE) scroller.scrollTop -= EDGE_STEP;
      else if (e.clientY > box.bottom - EDGE) scroller.scrollTop += EDGE_STEP;
    }
    const y = e.clientY - p.list.getBoundingClientRect().top;
    const first = p.rows[0]!;
    const last = p.rows[p.rows.length - 1]!;
    const own = p.rows[p.index]!;
    // the row stays within the list's rows
    const lo = first.offsetTop - own.offsetTop;
    const hi = last.offsetTop + last.offsetHeight - own.offsetTop - own.offsetHeight;
    const dy = Math.min(hi, Math.max(lo, y - (p.y - p.startTop)));
    const slot = dropSlot(p.rows.map((r) => r.offsetTop + r.offsetHeight / 2), own.offsetTop + own.offsetHeight / 2 + dy);
    const next = p.rows[p.index + 1] ?? p.rows[p.index - 1];
    const gap = next ? Math.abs(next.offsetTop - own.offsetTop) - (next.offsetTop > own.offsetTop ? own.offsetHeight : next.offsetHeight) : 0;
    const at = landingTop(p.rows.map((r) => ({ top: r.offsetTop, height: r.offsetHeight })), p.index, slot);
    setDrag({ from: p.index, slot, dy, step: own.offsetHeight + Math.max(0, gap), at, height: own.offsetHeight });
  };

  /** the props a row's press area takes (its index among the rows) */
  const rowProps = (index: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      // a finger scrolls the list
      if (e.pointerType === 'touch' || e.button !== 0 || e.ctrlKey || e.metaKey || press.current?.dragging) return;
      const rows = latest.current.rows();
      const row = rows[index];
      const list = row?.offsetParent as HTMLElement | null;
      if (!row || !list) return;
      press.current = { index, pointerId: e.pointerId, x: e.clientX, y: e.clientY, handle: e.currentTarget, row, list, rows, startTop: list.getBoundingClientRect().top, dragging: false };
    },
    onPointerMove: move,
    onPointerUp: (e: PointerEvent<HTMLElement>) => { if (press.current?.pointerId === e.pointerId) end(true); },
    onPointerCancel: () => end(false),
    // a picture in the row never starts the browser's own drag
    onDragStart: (e: DragEvent) => e.preventDefault(),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const to = keySlot(e, index, latest.current.rows().length);
      if (to === null) return;
      e.preventDefault();
      latest.current.onDrop(index, to);
    },
  });

  return { drag, rowProps };
}
