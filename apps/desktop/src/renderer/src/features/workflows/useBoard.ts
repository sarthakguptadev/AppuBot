// One workflow's board as it's edited: its steps and connections, what's picked, undo and redo (100 deep), and the
// save to the computer a moment after the last change (boardSync.ts). A copy from the computer (another window, the
// chat's bot) is put together with what's unsaved here, and the undo steps keep it: undo takes back only what was
// done here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Workflow } from '@appubot/protocol';
import { boardSync, letGo, type SaveState } from './boardSync';
import { rebaseHistory, sameBoard } from './boardMerge';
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
  // a saved workflow's board saves through its sync (boardSync.ts); a blank one, or a version on screen, through `persist`
  const sync = useMemo(() => (persist ? null : boardSync(w)), [persist ? null : w.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [doc, setDoc] = useState<BoardDoc>(() => { if (!sync) return docOf(w); sync.seen(w); return sync.doc; });
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const history = useRef<History>({ past: [], future: [] });
  const [, bump] = useState(0);
  const docRef = useRef(doc);
  docRef.current = doc;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const target = useRef({ sync, persist });
  target.current = { sync, persist };
  const flush = useCallback(() => {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = null;
    const { sync: s, persist: keep } = target.current;
    if (s) s.save();
    else keep?.(docRef.current);
  }, []);
  useEffect(() => () => flush(), [flush]);

  const show = (next: BoardDoc) => {
    docRef.current = next;
    setDoc(next);
    setSelected((s) => (s.size ? new Set([...s].filter((id) => next.nodes.some((n) => n.id === id) || next.annotations.some((a) => a.id === id))) : s));
  };
  // the computer's copy came in: the board keeps what's unsaved here on top of it, and the undo steps keep it too
  useEffect(() => {
    if (!sync) return;
    const off = sync.listen({
      outside: (o) => {
        history.current = { past: rebaseHistory(history.current.past, o.from, o.to), future: rebaseHistory(history.current.future, o.from, o.to) };
        show(o.doc);
        bump((n) => n + 1);
      },
      changed: () => bump((n) => n + 1),
    });
    // a blank workflow just saved: what was changed here since goes on top of the computer's copy
    if (docRef.current !== sync.doc && !sameBoard(docRef.current, sync.doc)) { sync.edit(docRef.current); sync.save(); }
    return () => { off(); letGo(sync); };
  }, [sync]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (sync) sync.seen(w);
    else if (!timer.current) setDoc(docOf(w));
  }, [w]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => {
    target.current.sync?.edit(docRef.current);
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
    show(r.doc);
    bump((n) => n + 1);
    save();
  };

  return {
    doc, change, flush, selected, setSelected,
    undo: () => move(undoOf), redo: () => move(redoOf),
    canUndo: history.current.past.length > 0, canRedo: history.current.future.length > 0,
    /** how the board's saves stand: saved (or saving), or held back by the connection or a refusal */
    saveState: (sync?.state ?? 'saved') as SaveState,
    /** Try again */
    retry: () => { flush(); sync?.retry(); },
    /** once what's changed has gone to the computer (or can't go now) */
    settled: (): Promise<void> => { flush(); return sync?.settled() ?? Promise.resolve(); },
  };
}
export type Board = ReturnType<typeof useBoard>;
