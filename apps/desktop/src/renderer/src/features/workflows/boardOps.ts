// What the board's commands do to it, as plain functions over the board (its steps, connections and groups): remove,
// duplicate, copy and paste, group and ungroup, lock, stacking order, reset size, a step put into a connection, tidy
// up, the alignment guides of a drag, and search. The board wires them to keys, menus and the tool bar.
import { WORKFLOW_GRID, WORKFLOW_NODE_BOUNDS, WORKFLOW_PORTS, newId, type WorkflowAnnotation, type WorkflowEdge, type WorkflowGroup, type WorkflowNode, type WorkflowStroke } from '@appubot/protocol';
import { groupsOn, nodeSize } from '@appubot/chat-core';
import { TIDY_COLUMN_GAP, snap, type Box, type Point } from './geometry';

export interface BoardDoc { nodes: WorkflowNode[]; edges: WorkflowEdge[]; groups: WorkflowGroup[]; annotations: WorkflowAnnotation[]; strokes: WorkflowStroke[] }
/** a step's size as drawn (measured on screen when it has been, else its kind's) */
export type SizeOf = (n: WorkflowNode) => { w: number; h: number };
export const defaultSize: SizeOf = (n) => nodeSize(n);
export const boxWith = (sizeOf: SizeOf) => (n: WorkflowNode): Box => ({ x: n.x, y: n.y, ...sizeOf(n) });

/** the box around some boxes, or null */
export function around(boxes: readonly Box[]): Box | null {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

export function removeNodes(d: BoardDoc, ids: ReadonlySet<string>): BoardDoc {
  const nodes = d.nodes.filter((n) => !ids.has(n.id));
  return { ...d, nodes, edges: d.edges.filter((e) => !ids.has(e.from) && !ids.has(e.to)), groups: groupsOn(nodes, d.groups) };
}

/** `nodes` (and the connections among them) added as new steps `by` away, renamed by `rename`; the new ids */
function addCopies(d: BoardDoc, nodes: readonly WorkflowNode[], edges: readonly WorkflowEdge[], by: Point, rename?: (name: string) => string): { doc: BoardDoc; ids: string[] } {
  const map = new Map(nodes.map((n) => [n.id, newId('wfn')]));
  const copies = nodes.map((n) => {
    const { locked: _l, ...rest } = n;
    return { ...rest, id: map.get(n.id)!, x: snap(n.x + by.x), y: snap(n.y + by.y), ...(n.name && rename ? { name: rename(n.name) } : {}) } as WorkflowNode;
  });
  const links = edges.filter((e) => map.has(e.from) && map.has(e.to)).map((e) => ({ id: newId('wfe'), from: map.get(e.from)!, to: map.get(e.to)!, ...(e.branch ? { branch: e.branch } : {}) }));
  return { doc: { ...d, nodes: [...d.nodes, ...copies], edges: [...d.edges, ...links] }, ids: copies.map((c) => c.id) };
}

/** copies of the steps, 32px down and right, with what joins them */
export function duplicate(d: BoardDoc, ids: readonly string[], rename: (name: string) => string): { doc: BoardDoc; ids: string[] } {
  const set = new Set(ids);
  return addCopies(d, d.nodes.filter((n) => set.has(n.id)), d.edges, { x: 32, y: 32 }, rename);
}

/* ------------------------------------------------------------- clipboard */

const CLIP = 'appubot/workflow-steps@1';
export interface Clip { nodes: WorkflowNode[]; edges: WorkflowEdge[] }
/** the steps as text for the clipboard: the steps and the connections among them */
export function copyText(d: BoardDoc, ids: readonly string[]): string {
  const set = new Set(ids);
  return JSON.stringify({ kind: CLIP, nodes: d.nodes.filter((n) => set.has(n.id)), edges: d.edges.filter((e) => set.has(e.from) && set.has(e.to)) });
}
export function readClip(text: string): Clip | null {
  try {
    const v = JSON.parse(text) as { kind?: unknown; nodes?: unknown; edges?: unknown };
    if (v?.kind !== CLIP || !Array.isArray(v.nodes) || !v.nodes.length) return null;
    return { nodes: v.nodes as WorkflowNode[], edges: Array.isArray(v.edges) ? (v.edges as WorkflowEdge[]) : [] };
  } catch { return null; }
}
/** the clipboard's steps added: the top-left at `at`, or 32px off where they were */
export function paste(d: BoardDoc, c: Clip, at?: Point): { doc: BoardDoc; ids: string[] } {
  const b = around(c.nodes.map((n) => ({ x: n.x, y: n.y, w: 0, h: 0 })))!;
  return addCopies(d, c.nodes, c.edges, at ? { x: at.x - b.x, y: at.y - b.y } : { x: 32, y: 32 });
}

/* ---------------------------------------------------------------- groups */

/** a group of the steps (each leaves any group it was in); null with fewer than two */
export function group(d: BoardDoc, ids: readonly string[]): { doc: BoardDoc; id: string } | null {
  const set = new Set(ids.filter((id) => d.nodes.some((n) => n.id === id)));
  if (set.size < 2) return null;
  const id = newId('wfg');
  const ordered = d.nodes.filter((n) => set.has(n.id)).map((n) => n.id);
  const rest = d.groups.map((g) => ({ ...g, ids: g.ids.filter((x) => !set.has(x)) })).filter((g) => g.ids.length);
  return { doc: { ...d, groups: [...rest, { id, name: '', ids: ordered }] }, id };
}
/** the groups any of these steps are in, undone */
export function ungroup(d: BoardDoc, ids: readonly string[]): BoardDoc | null {
  const set = new Set(ids);
  const groups = d.groups.filter((g) => !g.ids.some((x) => set.has(x)));
  return groups.length === d.groups.length ? null : { ...d, groups };
}
export const groupOf = (d: Pick<BoardDoc, 'groups'>, id: string): WorkflowGroup | undefined => d.groups.find((g) => g.ids.includes(id));

/* ---------------------------------------------------- lock, order, size */

/** locks them all, or unlocks them all when every one is locked */
export function toggleLock(d: BoardDoc, ids: readonly string[]): BoardDoc {
  const set = new Set(ids);
  const picked = d.nodes.filter((n) => set.has(n.id));
  const lock = picked.some((n) => !n.locked);
  return { ...d, nodes: d.nodes.map((n) => (set.has(n.id) ? setLock(n, lock) : n)) };
}
const setLock = (n: WorkflowNode, on: boolean): WorkflowNode => { const { locked: _l, ...rest } = n; return (on ? { ...rest, locked: true } : rest) as WorkflowNode; };
export const unlockAll = (d: BoardDoc): BoardDoc => ({ ...d, nodes: d.nodes.map((n) => (n.locked ? setLock(n, false) : n)) });

/** drawn last (on top) or first (under the rest) */
export function reorder(d: BoardDoc, ids: readonly string[], to: 'front' | 'back'): BoardDoc {
  const set = new Set(ids);
  const picked = d.nodes.filter((n) => set.has(n.id));
  const rest = d.nodes.filter((n) => !set.has(n.id));
  return { ...d, nodes: to === 'front' ? [...rest, ...picked] : [...picked, ...rest] };
}

export const isResized = (n: WorkflowNode): boolean => n.w !== undefined || n.h !== undefined;
export function resetSize(d: BoardDoc, ids: readonly string[]): BoardDoc {
  const set = new Set(ids);
  return { ...d, nodes: d.nodes.map((n) => { if (!set.has(n.id)) return n; const { w: _w, h: _h, ...rest } = n; return rest as WorkflowNode; }) };
}

/** the size a resize drag asks for, kept in the kind's bounds and on the grid (a kind whose height follows keeps none) */
export function resizeTo(n: WorkflowNode, w: number, h: number): Pick<WorkflowNode, 'w' | 'h'> {
  const b = WORKFLOW_NODE_BOUNDS[n.kind];
  const width = Math.min(b.w[1], Math.max(b.w[0], snap(w)));
  return b.h ? { w: width, h: Math.min(b.h[1], Math.max(b.h[0], snap(h))) } : { w: width };
}

/* --------------------------------------------------- a step into a link */

/**
 * `node` put into connection `edgeId`: the link becomes two through it when it can take and give, it sits between
 * the two steps, and the steps after it move right when there isn't room (`TIDY_COLUMN_GAP` apart, room for the ports and the line).
 */
export function insertOnEdge(d: BoardDoc, edgeId: string, node: WorkflowNode, sizeOf: SizeOf = defaultSize): BoardDoc | null {
  const e = d.edges.find((x) => x.id === edgeId);
  const a = e && d.nodes.find((n) => n.id === e.from);
  const b = e && d.nodes.find((n) => n.id === e.to);
  if (!e || !a || !b || !WORKFLOW_PORTS[node.kind].input || !WORKFLOW_PORTS[node.kind].output) return null;
  const sa = sizeOf(a);
  const sn = sizeOf(node);
  const x = snap(a.x + sa.w + TIDY_COLUMN_GAP);
  const placed = { ...node, x, y: snap(a.y) } as WorkflowNode;
  const push = Math.max(0, x + sn.w + TIDY_COLUMN_GAP - b.x);
  const after = push ? downstreamWith(d.edges, b.id) : new Set<string>();
  const nodes = [...d.nodes.map((n) => (after.has(n.id) && !n.locked ? { ...n, x: snap(n.x + push) } : n)), placed];
  const edges = [
    ...d.edges.filter((x) => x.id !== edgeId),
    { id: newId('wfe'), from: a.id, to: placed.id, ...(e.branch ? { branch: e.branch } : {}) },
    { id: newId('wfe'), from: placed.id, to: b.id, ...(WORKFLOW_PORTS[placed.kind].branches ? { branch: 'yes' as const } : {}) },
  ];
  return { ...d, nodes, edges };
}
const downstreamWith = (edges: readonly WorkflowEdge[], id: string): Set<string> => {
  const out = new Set([id]);
  const next = [id];
  while (next.length) { const at = next.pop()!; for (const e of edges) if (e.from === at && !out.has(e.to)) { out.add(e.to); next.push(e.to); } }
  return out;
};

/* ---------------------------------------------------------------- guides */

/** how near (in board px at 100%) an edge or a centre must come to another's to snap to it */
export const GUIDE_SNAP = 6;
export interface Guide { axis: 'x' | 'y'; at: number; from: number; to: number }
/**
 * Where a dragged box snaps: its left, centre or right to another's (and top, middle or bottom), when within
 * `threshold`; how far it moves to snap, and the guide lines to draw.
 */
export function guidesFor(box: Box, others: readonly Box[], threshold = GUIDE_SNAP): { dx: number; dy: number; lines: Guide[] } {
  const xs = (b: Box) => [b.x, b.x + b.w / 2, b.x + b.w];
  const ys = (b: Box) => [b.y, b.y + b.h / 2, b.y + b.h];
  let best = { dx: Infinity, dy: Infinity };
  for (const o of others) {
    for (const a of xs(box)) for (const b of xs(o)) if (Math.abs(b - a) <= threshold && Math.abs(b - a) < Math.abs(best.dx)) best = { ...best, dx: b - a };
    for (const a of ys(box)) for (const b of ys(o)) if (Math.abs(b - a) <= threshold && Math.abs(b - a) < Math.abs(best.dy)) best = { ...best, dy: b - a };
  }
  const dx = Number.isFinite(best.dx) ? best.dx : 0;
  const dy = Number.isFinite(best.dy) ? best.dy : 0;
  const moved = { ...box, x: box.x + dx, y: box.y + dy };
  const lines: Guide[] = [];
  const near = (u: number, v: number) => Math.abs(u - v) < 0.5;
  if (Number.isFinite(best.dx)) for (const a of xs(moved)) {
    const hits = others.filter((o) => xs(o).some((b) => near(a, b)));
    if (hits.length) lines.push({ axis: 'x', at: a, from: Math.min(moved.y, ...hits.map((o) => o.y)), to: Math.max(moved.y + moved.h, ...hits.map((o) => o.y + o.h)) });
  }
  if (Number.isFinite(best.dy)) for (const a of ys(moved)) {
    const hits = others.filter((o) => ys(o).some((b) => near(a, b)));
    if (hits.length) lines.push({ axis: 'y', at: a, from: Math.min(moved.x, ...hits.map((o) => o.x)), to: Math.max(moved.x + moved.w, ...hits.map((o) => o.x + o.w)) });
  }
  return { dx, dy, lines };
}

/* ---------------------------------------------------------------- search */

/** the text each kind holds, field by field: what search looks through besides a name and the newest result */
export function fieldsOf(n: WorkflowNode | WorkflowAnnotation): string[] {
  switch (n.kind) {
    case 'prompt': return [n.text];
    case 'asset': return [n.file?.name ?? ''];
    case 'llm': return [n.prompt, n.system];
    case 'agent': return [n.task];
    case 'condition': return [n.rule, n.check];
    case 'approval': return [n.question];
    case 'output': return [n.path ?? '', n.title, n.message];
    case 'note': case 'text': case 'shape': return [n.text];
    default: return [];
  }
}
export interface SearchHit { id: string; kind: WorkflowNode['kind'] | WorkflowAnnotation['kind']; name?: string; text: string }
/**
 * What `q` finds on the board: steps (every word in the name, the kind, a field or the newest result), then notes, text
 * and shapes, each with the text it was found in (else its first text); in the board's reading order.
 */
export function search(d: Pick<BoardDoc, 'nodes' | 'annotations'>, q: string, result?: (id: string) => string | undefined, kindName: (kind: SearchHit['kind']) => string = (k) => k): SearchHit[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const all = [...d.nodes.map((x) => ({ x, step: true })), ...d.annotations.map((x) => ({ x, step: false }))].sort((a, b) => a.x.y - b.x.y || a.x.x - b.x.x);
  return all.flatMap(({ x, step }) => {
    const name = 'name' in x ? x.name?.trim() || undefined : undefined;
    const texts = [...fieldsOf(x), ...(step ? [result?.(x.id) ?? ''] : [])].filter((v) => v.trim());
    const hay = [name ?? '', kindName(x.kind), ...texts].join(' ').toLowerCase();
    if (!words.every((w) => hay.includes(w))) return [];
    const text = texts.find((v) => words.some((w) => v.toLowerCase().includes(w))) ?? texts[0] ?? '';
    return [{ id: x.id, kind: x.kind, name, text }];
  });
}
/** a line of `text` around where `q` first shows, cut to about 72 characters */
export function snippet(text: string, q: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const word = q.toLowerCase().split(/\s+/).find((w) => w && flat.toLowerCase().includes(w));
  const at = word ? flat.toLowerCase().indexOf(word) : 0;
  const start = Math.max(0, at - 24);
  return `${start > 0 ? '…' : ''}${flat.slice(start, start + 72)}${start + 72 < flat.length ? '…' : ''}`;
}

/** steps in reading order (rows top to bottom, then left to right): what Tab walks */
export const readingOrder = (nodes: readonly WorkflowNode[]): WorkflowNode[] => [...nodes].sort((a, b) => (Math.abs(a.y - b.y) < WORKFLOW_GRID * 4 ? a.x - b.x : a.y - b.y));

