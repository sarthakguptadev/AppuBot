// One workflow's board as it's edited: its steps and connections, what's picked, undo and redo (100 deep), and the
// save to the computer a moment after the last change. The computer's copy wins while nothing here waits to be saved.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Workflow } from '@appubot/protocol';
import { saveWorkflow } from './workflowsClient';
import type { BoardDoc } from './boardOps';

export type { BoardDoc };

/** undo keeps this many steps back */
export const UNDO_DEPTH = 100;
/** changes wait this long for more before they are saved */
const SAVE_MS = 450;

/** the undo stack as plain data: what `undo` and `redo` move between (tested on its own) */
export interface History { past: BoardDoc[]; future: BoardDoc[] }
export const record = (h: History, before: BoardDoc): History => ({ past: [...h.past, before].slice(-UNDO_DEPTH), future: [] });
export function undoOf(h: History, now: BoardDoc): { h: History; doc: BoardDoc } | null {
  const doc = h.past.at(-1);
  return doc ? { h: { past: h.past.slice(0, -1), future: [now, ...h.future] }, doc } : null;
}
export function redoOf(h: History, now: BoardDoc): { h: History; doc: BoardDoc } | null {
  const doc = h.future[0];
  return doc ? { h: { past: [...h.past, now].slice(-UNDO_DEPTH), future: h.future.slice(1) }, doc } : null;
}

/** `persist` keeps the board (by default, saved on the workflow); a blank workflow not yet saved passes its own */
const NO_GROUPS: BoardDoc['groups'] = [];
const NO_MARKS: BoardDoc['annotations'] = [];
const NO_STROKES: BoardDoc['strokes'] = [];
export const docOf = (w: Pick<Workflow, 'nodes' | 'edges' | 'groups' | 'annotations' | 'strokes'>): BoardDoc =>
  ({ nodes: w.nodes, edges: w.edges, groups: w.groups ?? NO_GROUPS, annotations: w.annotations ?? NO_MARKS, strokes: w.strokes ?? NO_STROKES });

export function useBoard(w: Workflow, persist?: (doc: BoardDoc) => void) {
  const [doc, setDoc] = useState<BoardDoc>(() => docOf(w));
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const history = useRef<History>({ past: [], future: [] });
  const [, bump] = useState(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // where a save goes: read when it goes, so one waiting as a blank workflow is saved under its new id goes there
  const target = useRef({ id: w.id, persist });
  target.current = { id: w.id, persist };
  const flush = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    const { id, persist: keep } = target.current;
    if (keep) keep(docRef.current);
    else void saveWorkflow(id, docRef.current);
  }, []);
  useEffect(() => { if (!timer.current) setDoc(docOf(w)); }, [w.nodes, w.edges, w.groups, w.annotations, w.strokes]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => flush(), [flush]);

  const save = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_MS);
  };

  /**
   * A change to the board. `live`: part of a drag (shown, not yet in undo); the drag's last change passes `from`, the
   * board as the drag found it, so one undo takes the whole drag back.
   */
  const change = useCallback((next: BoardDoc | ((d: BoardDoc) => BoardDoc), o: { live?: boolean; from?: BoardDoc } = {}) => {
    const before = docRef.current;
    const after = typeof next === 'function' ? next(before) : next;
    if (after === before) return;
    if (!o.live) { history.current = record(history.current, o.from ?? before); bump((n) => n + 1); }
    docRef.current = after;
    setDoc(after);
    save();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (fn: typeof undoOf) => {
    const r = fn(history.current, docRef.current);
    if (!r) return;
    history.current = r.h;
    docRef.current = r.doc;
    setDoc(r.doc);
    setSelected((s) => new Set([...s].filter((id) => r.doc.nodes.some((n) => n.id === id) || r.doc.annotations.some((a) => a.id === id))));
    bump((n) => n + 1);
    save();
  };

  return {
    doc, change, flush, selected, setSelected,
    undo: () => move(undoOf), redo: () => move(redoOf),
    canUndo: history.current.past.length > 0, canRedo: history.current.future.length > 0,
  };
}
export type Board = ReturnType<typeof useBoard>;
