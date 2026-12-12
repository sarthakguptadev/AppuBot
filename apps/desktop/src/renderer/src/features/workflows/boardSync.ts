// A board's saves to the computer, kept apart from the page so they go on when the page closes. Each save says which
// copy of the computer's it was made from (its `updatedAt`); a computer that has a newer copy says so instead of
// saving over it, and the two are put together (boardMerge.ts) and saved again. Saves go one at a time, the newest
// board each time. A save the connection cut off keeps the board as it is here and goes again when the connection is
// back (or on Try again); a copy the computer sends meanwhile is put together with it, never put in its place.
import type { Workflow } from '@appubot/protocol';
import { activeComputer } from '../../lib/gateway';
import { getState, useStore } from '../../lib/store';
import { keepWorkflow, saveBoard } from './workflowsClient';
import type { BoardDoc } from './boardOps';
import { mergeBoards, sameBoard } from './boardMerge';

export type SaveState = 'saved' | 'saving' | 'offline' | 'failed';
/** a save's answer: saved (the computer's copy now), a newer copy there, the connection gone, the workflow gone, or refused */
export type BoardSaved =
  | { ok: true; w: Workflow }
  | { ok: false; why: 'conflict'; w?: Workflow }
  | { ok: false; why: 'offline' | 'gone' | 'refused' };
/** the computer's copy went from `from` to `to` and the board here is now `doc` */
export interface Outside { from: BoardDoc; to: BoardDoc; doc: BoardDoc }
export interface SyncIo {
  send: (id: string, doc: BoardDoc, base: number) => Promise<BoardSaved>;
  /** the computer's copy, kept in the list */
  keep: (w: Workflow) => void;
}
interface Listener { outside?: (o: Outside) => void; changed?: () => void }

/** a newer copy is put together and saved again this many times in a row before the save is said to have failed */
const CONFLICT_TRIES = 3;

export const boardOf = (w: Pick<Workflow, 'nodes' | 'edges' | 'groups' | 'annotations' | 'strokes'>): BoardDoc =>
  ({ nodes: w.nodes, edges: w.edges, groups: w.groups ?? [], annotations: w.annotations ?? [], strokes: w.strokes ?? [] });

export class BoardSync {
  /** the computer's copy the board here was last in step with, and its `updatedAt` */
  base: BoardDoc;
  rev: number;
  /** the board here */
  doc: BoardDoc;
  /** the board here has changes the computer doesn't have yet */
  dirty = false;
  state: SaveState = 'saved';
  private flying = false;
  /** a copy that came while a save was out: looked at once its answer is in */
  private held: Workflow | null = null;
  private tries = 0;
  private waiters: (() => void)[] = [];
  private readonly listeners = new Set<Listener>();

  constructor(readonly id: string, w: Workflow, private readonly io: SyncIo, private readonly onGone: () => void = () => {}) {
    this.base = boardOf(w);
    this.rev = w.updatedAt;
    this.doc = this.base;
  }

  listen(l: Listener): () => void { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
  get idle(): boolean { return !this.flying && !this.dirty && this.state === 'saved'; }
  get watched(): boolean { return this.listeners.size > 0; }

  /** the board here changed (saved on `save`) */
  edit(doc: BoardDoc): void { this.doc = doc; this.dirty = true; }

  /** what's changed goes to the computer (after the save out now, if one is) */
  save(): void {
    if (this.flying || !this.dirty || (this.state === 'offline' && getState().conn !== 'connected')) return;
    void this.go();
  }

  /** Try again, or the connection back */
  retry(): void {
    if (this.flying || !this.dirty) return;
    this.tries = 0;
    void this.go();
  }

  /** once nothing is out (saved, or held back by the connection or a refusal) */
  settled(): Promise<void> {
    if (!this.flying && (!this.dirty || this.state === 'offline' || this.state === 'failed')) return Promise.resolve();
    return new Promise((r) => this.waiters.push(r));
  }

  /** a copy of the workflow from the computer (an answer, an event, the list read again) */
  seen(w: Workflow): void {
    if (w.updatedAt <= this.rev) return;
    if (this.flying) { if (!this.held || w.updatedAt > this.held.updatedAt) this.held = w; return; }
    this.outside(w);
    if (this.dirty && this.state === 'saved') this.save();
  }

  private async go(): Promise<void> {
    this.flying = true;
    const sent = this.doc;
    this.dirty = false;
    this.set('saving');
    const r = await this.io.send(this.id, sent, this.rev);
    this.flying = false;
    if (r.ok) {
      this.tries = 0;
      if (r.w.updatedAt >= this.rev) { this.base = boardOf(r.w); this.rev = r.w.updatedAt; }
      this.io.keep(r.w);
    } else if (r.why === 'gone') {
      this.dirty = false;
      this.held = null;
      this.set('saved');
      this.onGone();
      return;
    } else {
      this.dirty = true;
      const newer = r.why === 'conflict' && r.w && r.w.updatedAt > this.rev ? r.w : null;
      if (newer && ++this.tries <= CONFLICT_TRIES) {
        this.held = null;
        this.outside(newer);
        this.io.keep(newer);
      } else {
        const held = this.held;
        this.held = null;
        if (held) this.outside(held);
        this.set(r.why === 'offline' ? 'offline' : 'failed');
        return;
      }
    }
    const held = this.held;
    this.held = null;
    if (held && held.updatedAt > this.rev) this.outside(held);
    if (this.dirty) void this.go();
    else this.set('saved');
  }

  /** the computer's copy is now `w`: the board here keeps its unsaved changes on top of it */
  private outside(w: Workflow): void {
    const from = this.base;
    const to = boardOf(w);
    this.base = to;
    this.rev = w.updatedAt;
    const doc = this.dirty ? mergeBoards(from, this.doc, to, 'here') : to;
    this.doc = doc;
    this.dirty = !sameBoard(doc, to);
    for (const l of this.listeners) l.outside?.({ from, to, doc });
  }

  private set(state: SaveState): void {
    const was = this.state;
    this.state = state;
    if (!this.flying && (!this.dirty || state === 'offline' || state === 'failed')) { const w = this.waiters; this.waiters = []; for (const r of w) r(); }
    if (was !== state) for (const l of this.listeners) l.changed?.();
  }
}

/* ---------------------------------------------------------- one per workflow */

const syncs = new Map<string, BoardSync>();
let listening = false;

/** the saves of workflow `w` on the computer on screen (the same one while it has any to make, page open or not) */
export function boardSync(w: Workflow): BoardSync {
  const key = `${activeComputer()}\n${w.id}`;
  let s = syncs.get(key);
  if (!s) {
    s = new BoardSync(w.id, w, { send: saveBoard, keep: keepWorkflow }, () => syncs.delete(key));
    syncs.set(key, s);
  }
  if (!listening) {
    listening = true;
    // the connection back: what it held back goes now
    useStore.subscribe((now, before) => {
      if (now.conn !== 'connected' || before.conn === 'connected') return;
      const here = `${activeComputer()}\n`;
      for (const [k, x] of syncs) if (k.startsWith(here) && x.state === 'offline') x.retry();
    });
  }
  return s;
}

/** a page let go of `s`: forgotten once it has nothing left to save */
export function letGo(s: BoardSync): void {
  if (s.watched || !s.idle) return;
  for (const [k, x] of syncs) if (x === s) syncs.delete(k);
}

/** forgets every board's saves (between tests) */
export function forgetBoardSyncs(): void { syncs.clear(); }
