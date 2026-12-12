// Two copies of a board that went apart from one they share (`base`): this window's and the computer's (another
// window, the phone, the chat's bot, a version brought back). Each step, connection, group, mark and line is matched by
// its id; what only one side changed keeps that change, and a step both sides changed is put together setting by
// setting (where both changed the same setting, `prefer` decides). A connection left without its two steps, or one the
// board no longer allows, is dropped; groups keep only steps still there. Pure, so the board and its tests share it.
import type { WorkflowEdge } from '@appubot/protocol';
import { connectionProblem, groupsOn } from '@appubot/chat-core';
import type { BoardDoc } from './boardOps';

export type Side = 'here' | 'there';

/** the same value, however its keys are ordered */
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === (b as unknown[]).length && a.every((x, i) => same(x, (b as unknown[])[i]));
  const ka = Object.keys(a).filter((k) => (a as Record<string, unknown>)[k] !== undefined);
  const kb = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

export const sameBoard = (a: BoardDoc, b: BoardDoc): boolean => same(a, b);

/** one thing both sides changed, put together setting by setting */
function mergeFields<T extends object>(base: T, here: T, there: T, prefer: Side): T {
  const b = base as Record<string, unknown>;
  const m = here as Record<string, unknown>;
  const th = there as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(th), ...Object.keys(m)])) {
    const v = same(m[k], b[k]) ? th[k] : same(th[k], b[k]) ? m[k] : prefer === 'here' ? m[k] : th[k];
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}

/**
 * The things of one kind, matched by id. Removed on one side and untouched on the other: gone. Removed on one side and
 * changed on the other: the change stays (nothing anyone did is lost). In the order the computer has them, then the
 * ones only this window has, in its order.
 */
export function mergeById<T extends { id: string }>(base: readonly T[], here: readonly T[], there: readonly T[], prefer: Side, fields = false): T[] {
  const b = new Map(base.map((x) => [x.id, x]));
  const m = new Map(here.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const t of there) {
    const was = b.get(t.id);
    const my = m.get(t.id);
    if (!my) { if (!was || !same(t, was)) out.push(t); continue; }
    if (!was) { out.push(prefer === 'here' ? my : t); continue; }
    if (same(my, was)) out.push(t);
    else if (same(t, was)) out.push(my);
    else out.push(fields ? mergeFields(was, my, t, prefer) : prefer === 'here' ? my : t);
  }
  const listed = new Set(there.map((x) => x.id));
  for (const my of here) {
    if (listed.has(my.id)) continue;
    const was = b.get(my.id);
    if (!was || !same(my, was)) out.push(my);
  }
  return out;
}

/** `here` and `there` (both from `base`) as one board */
export function mergeBoards(base: BoardDoc, here: BoardDoc, there: BoardDoc, prefer: Side): BoardDoc {
  if (sameBoard(here, base)) return there;
  if (sameBoard(there, base) || sameBoard(here, there)) return here;
  const nodes = mergeById(base.nodes, here.nodes, there.nodes, prefer, true);
  const edges: WorkflowEdge[] = [];
  for (const e of mergeById(base.edges, here.edges, there.edges, prefer)) {
    if (!connectionProblem(nodes, edges, e.from, e.to, e.branch)) edges.push(e);
  }
  return {
    nodes,
    edges,
    groups: groupsOn(nodes, mergeById(base.groups, here.groups, there.groups, prefer, true)),
    annotations: mergeById(base.annotations, here.annotations, there.annotations, prefer, true),
    strokes: mergeById(base.strokes, here.strokes, there.strokes, prefer),
  };
}

/**
 * The undo steps once the computer's copy went from `from` to `to` (another window, the chat's bot): each keeps the
 * change from outside, so going back undoes only what was done here; where both touched the same setting, the outside
 * change stays.
 */
export function rebaseHistory(list: readonly BoardDoc[], from: BoardDoc, to: BoardDoc): BoardDoc[] {
  return list.map((d) => mergeBoards(from, d, to, 'there'));
}
