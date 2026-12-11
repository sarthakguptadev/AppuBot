// Tidy up: the board laid out left to right by how its steps feed each other. Each joined set of steps is laid out on its
// own (columns by how far along the connections a step is, rows ordered so lines cross as little as they can, each step
// level with what feeds it), the sets stacked top to bottom, and the steps joined to nothing set in rows underneath.
// Groups move as one; locked steps stay and the rest settles clear of them; loose notes, text and shapes near a step
// move with it.
import { WORKFLOW_GRID, type WorkflowNode } from '@appubot/protocol';
import { nodeSize } from '@appubot/chat-core';

interface Point { x: number; y: number }
interface Box extends Point { w: number; h: number }
const snap = (v: number) => Math.round(v / WORKFLOW_GRID) * WORKFLOW_GRID;
const intersects = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** clear room between columns (both ports and a short line fit), between rows in a column, and between one joined set and the next */
export const TIDY_COLUMN_GAP = 112;
export const TIDY_GAP = 48;
export const TIDY_SET_GAP = 96;
/** steps joined to nothing wrap into rows at least this wide */
const LOOSE_WIDTH = 1200;
/** passes over the columns that reorder rows to uncross lines */
const ORDER_PASSES = 4;
/** what settles below a locked step keeps this much room under it */
const CLEAR_GAP = 24;
/** a loose label this near a step (edge to edge) moves with it */
const LABEL_REACH = 160;
/** kinds that label the board rather than run */
const LABEL_KINDS: ReadonlySet<string> = new Set(['text', 'note', 'shape']);

export interface LayoutItem { id: string; box: Box }
export interface Link { from: string; to: string }

const middle = (b: Box) => b.y + b.h / 2;
const average = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/** the joined sets: ids reachable from each other by links, either way */
function joinedSets(ids: readonly string[], links: readonly Link[]): string[][] {
  const near = new Map(ids.map((id) => [id, [] as string[]]));
  for (const l of links) { near.get(l.from)!.push(l.to); near.get(l.to)!.push(l.from); }
  const seen = new Set<string>();
  const sets: string[][] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    const set: string[] = [];
    const todo = [id];
    seen.add(id);
    while (todo.length) {
      const at = todo.pop()!;
      set.push(at);
      for (const x of near.get(at)!) if (!seen.has(x)) { seen.add(x); todo.push(x); }
    }
    sets.push(set);
  }
  return sets;
}

/** the links with any that close a loop left out, walking from the leftmost first */
function withoutLoops(ids: readonly string[], links: readonly Link[], boxes: ReadonlyMap<string, Box>): Link[] {
  const out = new Map(ids.map((id) => [id, [] as Link[]]));
  for (const l of links) out.get(l.from)!.push(l);
  const state = new Map<string, 'open' | 'done'>();
  const kept: Link[] = [];
  const walk = (id: string) => {
    state.set(id, 'open');
    for (const l of out.get(id)!) {
      const s = state.get(l.to);
      if (s === 'open') continue;
      kept.push(l);
      if (!s) walk(l.to);
    }
    state.set(id, 'done');
  };
  for (const id of [...ids].sort((a, b) => boxes.get(a)!.x - boxes.get(b)!.x)) if (!state.has(id)) walk(id);
  return kept;
}

/** each id's column: one past the furthest column feeding it; a start that only feeds sits just before what it feeds */
function columnOf(ids: readonly string[], links: readonly Link[]): Map<string, number> {
  const ins = new Map(ids.map((id) => [id, [] as string[]]));
  const outs = new Map(ids.map((id) => [id, [] as string[]]));
  for (const l of links) { ins.get(l.to)!.push(l.from); outs.get(l.from)!.push(l.to); }
  const left = new Map(ids.map((id) => [id, ins.get(id)!.length]));
  const order = ids.filter((id) => left.get(id) === 0);
  for (let i = 0; i < order.length; i++) {
    for (const to of outs.get(order[i]!)!) {
      left.set(to, left.get(to)! - 1);
      if (left.get(to) === 0) order.push(to);
    }
  }
  const col = new Map<string, number>();
  for (const id of order) col.set(id, ins.get(id)!.reduce((m, f) => Math.max(m, col.get(f)! + 1), 0));
  for (const id of [...order].reverse()) {
    const to = outs.get(id)!;
    if (ins.get(id)!.length === 0 && to.length) col.set(id, Math.min(...to.map((x) => col.get(x)!)) - 1);
  }
  return col;
}

/** the columns, each ordered top to bottom: first by where things are, then by where the neighbours of each sit */
function rowsIn(col: ReadonlyMap<string, number>, links: readonly Link[], boxes: ReadonlyMap<string, Box>): string[][] {
  const cols: string[][] = [];
  for (const [id, c] of col) (cols[c] ??= []).push(id);
  for (const list of cols) list.sort((a, b) => middle(boxes.get(a)!) - middle(boxes.get(b)!));
  const row = new Map<string, number>();
  const note = () => cols.forEach((list) => list.forEach((id, i) => row.set(id, i)));
  const pull = (list: string[], from: 'in' | 'out') => {
    const key = new Map(list.map((id) => {
      const ns = links.filter((l) => (from === 'in' ? l.to === id : l.from === id)).map((l) => row.get(from === 'in' ? l.from : l.to)!);
      return [id, ns.length ? average(ns) : row.get(id)!] as const;
    }));
    list.sort((a, b) => key.get(a)! - key.get(b)!);
    note();
  };
  note();
  for (let pass = 0; pass < ORDER_PASSES; pass++) {
    for (let c = 1; c < cols.length; c++) pull(cols[c]!, 'in');
    for (let c = cols.length - 2; c >= 0; c--) pull(cols[c]!, 'out');
  }
  return cols;
}

interface Block { at: Map<string, Point>; w: number; h: number }

/** the boxes moved so the top left of them all is 0,0 */
function block(placed: ReadonlyMap<string, Box>): Block {
  const all = [...placed.values()];
  const x0 = Math.min(...all.map((b) => b.x));
  const y0 = Math.min(...all.map((b) => b.y));
  return {
    at: new Map([...placed].map(([id, b]) => [id, { x: b.x - x0, y: b.y - y0 }])),
    w: Math.max(...all.map((b) => b.x + b.w)) - x0,
    h: Math.max(...all.map((b) => b.y + b.h)) - y0,
  };
}

/** one joined set laid out: column after column, each step as level with what feeds it as the rows allow */
function layOutSet(ids: readonly string[], links: readonly Link[], boxes: ReadonlyMap<string, Box>): Block {
  const kept = withoutLoops(ids, links, boxes);
  const cols = rowsIn(columnOf(ids, kept), kept, boxes);
  const placed = new Map<string, Box>();
  let x = 0;
  for (const list of cols) {
    if (!list?.length) continue;
    const want = list.map((id) => {
      const from = kept.filter((l) => l.to === id && placed.has(l.from)).map((l) => middle(placed.get(l.from)!));
      return from.length ? average(from) : null;
    });
    const tops: number[] = [];
    let next = -Infinity;
    list.forEach((id, i) => {
      const h = boxes.get(id)!.h;
      const w = want[i] ?? null;
      const top = Math.max(next, w === null ? (next === -Infinity ? 0 : next) : w - h / 2);
      tops.push(top);
      next = top + h + TIDY_GAP;
    });
    const off = list.flatMap((id, i) => (want[i] === null ? [] : [tops[i]! + boxes.get(id)!.h / 2 - want[i]!]));
    const shift = off.length ? average(off) : 0;
    list.forEach((id, i) => { const b = boxes.get(id)!; placed.set(id, { x, y: tops[i]! - shift, w: b.w, h: b.h }); });
    x += Math.max(...list.map((id) => boxes.get(id)!.w)) + TIDY_COLUMN_GAP;
  }
  return block(placed);
}

/** steps joined to nothing, in rows no wider than `width` */
function layOutLoose(ids: readonly string[], boxes: ReadonlyMap<string, Box>, width: number): Block {
  const placed = new Map<string, Box>();
  let x = 0;
  let y = 0;
  let tall = 0;
  for (const id of ids) {
    const b = boxes.get(id)!;
    if (x > 0 && x + b.w > width) { x = 0; y += tall + TIDY_GAP; tall = 0; }
    placed.set(id, { x, y, w: b.w, h: b.h });
    x += b.w + TIDY_COLUMN_GAP;
    tall = Math.max(tall, b.h);
  }
  return block(placed);
}

/** where each item's top left goes, the whole starting from the items' top left */
export function layOut(items: readonly LayoutItem[], links: readonly Link[]): Map<string, Point> {
  const out = new Map<string, Point>();
  if (!items.length) return out;
  const boxes = new Map(items.map((u) => [u.id, u.box]));
  const unique = new Map<string, Link>();
  for (const l of links) if (l.from !== l.to && boxes.has(l.from) && boxes.has(l.to)) unique.set(`${l.from}>${l.to}`, l);
  const all = [...unique.values()];
  const corner = (ids: readonly string[]) => ({ x: Math.min(...ids.map((id) => boxes.get(id)!.x)), y: Math.min(...ids.map((id) => boxes.get(id)!.y)) });
  const byPlace = (a: readonly string[], b: readonly string[]) => corner(a).y - corner(b).y || corner(a).x - corner(b).x;
  const sets = joinedSets(items.map((u) => u.id), all).sort(byPlace);
  const flows = sets.filter((s) => s.length > 1).map((s) => layOutSet(s, all.filter((l) => s.includes(l.from)), boxes));
  const loose = sets.filter((s) => s.length === 1).flat();
  const blocks = loose.length ? [...flows, layOutLoose(loose, boxes, Math.max(LOOSE_WIDTH, ...flows.map((f) => f.w)))] : flows;
  const start = corner(items.map((u) => u.id));
  let y = start.y;
  for (const b of blocks) {
    for (const [id, p] of b.at) out.set(id, { x: start.x + p.x, y: y + p.y });
    y += b.h + TIDY_SET_GAP;
  }
  return out;
}

const gapBetween = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w)), Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h)));
const moved = (b: Box, by: Point): Box => ({ ...b, x: b.x + by.x, y: b.y + by.y });

/**
 * The board tidied: every step's new top left, or null when nothing would move. Groups move as one (a group holding a
 * locked step stays, as do locked steps); what moves settles below anything that stays where they'd meet; a note, text
 * or shape joined to nothing follows the nearest step within reach, or stays, and moves down out of the way if covered.
 */
export function tidy(
  nodes: readonly WorkflowNode[],
  edges: readonly Link[],
  sizeOf: (n: WorkflowNode) => { w: number; h: number } = nodeSize,
  groups: readonly { id: string; ids: readonly string[] }[] = [],
): Map<string, Point> | null {
  if (nodes.length < 2) return null;
  const boxOf = (n: WorkflowNode): Box => ({ x: n.x, y: n.y, ...sizeOf(n) });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const joined = new Set(edges.flatMap((e) => [e.from, e.to]));
  const inGroup = new Map<string, string>();
  const members = new Map<string, string[]>();
  const items: LayoutItem[] = [];
  for (const g of groups) {
    const ns = g.ids.map((id) => byId.get(id)).filter((n): n is WorkflowNode => !!n);
    if (!ns.length) continue;
    for (const n of ns) inGroup.set(n.id, g.id);
    if (ns.some((n) => n.locked)) continue;
    const bs = ns.map(boxOf);
    const x = Math.min(...bs.map((b) => b.x));
    const y = Math.min(...bs.map((b) => b.y));
    items.push({ id: g.id, box: { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y } });
    members.set(g.id, ns.map((n) => n.id));
  }
  const labels: WorkflowNode[] = [];
  for (const n of nodes) {
    if (inGroup.has(n.id) || n.locked) continue;
    if (LABEL_KINDS.has(n.kind) && !joined.has(n.id)) { labels.push(n); continue; }
    items.push({ id: n.id, box: boxOf(n) });
    members.set(n.id, [n.id]);
  }
  const itemOf = (id: string) => inGroup.get(id) ?? id;
  const at = layOut(items, edges.map((e) => ({ from: itemOf(e.from), to: itemOf(e.to) })));
  const moving = new Set([...members.values()].flat());
  const labelIds = new Set(labels.map((n) => n.id));
  const still = nodes.filter((n) => !moving.has(n.id) && !labelIds.has(n.id)).map(boxOf);
  const under = (b: Box) => Math.ceil((b.y + b.h + CLEAR_GAP) / WORKFLOW_GRID) * WORKFLOW_GRID;
  const placed = items.map((u) => ({ u, box: { ...u.box, x: snap(at.get(u.id)!.x), y: snap(at.get(u.id)!.y) } }));
  let drop = 0;
  for (;;) {
    let more: number | undefined;
    for (const { box } of placed) {
      const hit = still.find((s) => intersects(moved(box, { x: 0, y: drop }), s));
      if (hit) { more = under(hit) - box.y; break; }
    }
    if (more === undefined) break;
    drop = more;
  }
  const shift = new Map(placed.map(({ u, box }) => [u.id, { x: box.x - u.box.x, y: box.y + drop - u.box.y }]));
  const out = new Map<string, Point>(nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  for (const u of items) for (const id of members.get(u.id)!) { const n = byId.get(id)!; const s = shift.get(u.id)!; out.set(id, { x: n.x + s.x, y: n.y + s.y }); }
  const taken: Box[] = [...items.map((u) => moved(u.box, shift.get(u.id)!)), ...still];
  for (const n of [...labels].sort((a, b) => a.y - b.y)) {
    const b = boxOf(n);
    const near = items.map((u) => ({ u, d: gapBetween(b, u.box) })).filter((x) => x.d <= LABEL_REACH).sort((x, y) => x.d - y.d)[0];
    let spot = near ? { ...b, x: snap(b.x + shift.get(near.u.id)!.x), y: snap(b.y + shift.get(near.u.id)!.y) } : b;
    for (let hit = taken.find((t) => intersects(spot, t)); hit; hit = taken.find((t) => intersects(spot, t))) spot = { ...spot, y: under(hit) };
    taken.push(spot);
    out.set(n.id, { x: spot.x, y: spot.y });
  }
  return nodes.every((n) => { const p = out.get(n.id)!; return p.x === n.x && p.y === n.y; }) ? null : out;
}
