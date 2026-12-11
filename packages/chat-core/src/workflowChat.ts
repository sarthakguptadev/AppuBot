/**
 * A workflow's chat (protocol `workflowChat.ts`): what its bot is told with each request, a board with the bot's edits
 * applied, and what a turn changed: the steps it touched (added, changed, removed, connected), that change picked out
 * of everything that happened on the board meanwhile, and the board with it taken back or made again. One place for
 * the computer and the apps.
 */
import { WORKFLOW_GRID, newId, type AgentWorkflowNode, type WorkflowChatStep, type WorkflowEdge, type WorkflowEdit, type WorkflowGroup, type WorkflowNode } from '@appubot/protocol';
import { WorkflowNodeSchema } from '@appubot/protocol';
import { connectionProblem, groupsOn, nodeSize } from './workflows';

/** a board: its steps and connections (and groups, kept as they stand) */
export interface WorkflowBoard { nodes: WorkflowNode[]; edges: WorkflowEdge[]; groups?: WorkflowGroup[] }

export type WorkflowChangeOp = 'added' | 'changed' | 'removed' | 'connected';
/** a step a change touched */
export interface WorkflowChangeItem { id: string; kind: WorkflowNode['kind']; name: string; op: WorkflowChangeOp }

/**
 * What the chat's bot is told ahead of the person's words: the workflow it changes and how, and the steps the message
 * is about.
 */
export function workflowChatPreface(c: { id: string; workflow: string; steps: readonly WorkflowChatStep[] }): string {
  return [
    `(You are this workflow's builder, in its own chat: "${c.workflow}", id ${c.id}, on the person's board. Read it with get_workflow and change it only with edit_workflow and that id: each edit shows on the board as you make it. Don't read, change or run other workflows, and don't do other work; for that, the person can ask one of the other bots. Reply in one or two short sentences saying what you changed or what you need to know, without repeating the workflow.`,
    c.steps.length ? `The person picked these steps: ${c.steps.map((s) => `${s.id} ("${s.name}")`).join(', ')}.)` : 'The person picked no step.)',
  ].join('\n');
}

const snapTo = (v: number) => Math.round(v / WORKFLOW_GRID) * WORKFLOW_GRID;
const GAP_X = 64;
const GAP_Y = 40;

/** where a new step goes: to the right of the steps feeding it, else right of the board, below any step already there */
function spotFor(nodes: readonly WorkflowNode[], feeds: readonly WorkflowNode[]): { x: number; y: number } {
  const right = (n: WorkflowNode) => n.x + nodeSize(n).w;
  const from = feeds.length ? feeds : nodes.length ? [nodes.reduce((a, b) => (right(b) > right(a) ? b : a))] : [];
  if (!from.length) return { x: 0, y: 0 };
  const x = snapTo(Math.max(...from.map(right)) + GAP_X);
  let y = snapTo(Math.min(...from.map((n) => n.y)));
  for (let i = 0; i < 60; i++) {
    const hit = nodes.find((n) => n.x < x + 320 && right(n) > x && n.y < y + 160 && n.y + nodeSize(n).h > y);
    if (!hit) break;
    y = snapTo(hit.y + nodeSize(hit).h + GAP_Y);
  }
  return { x, y };
}

/**
 * A board with edits applied in order (null when nothing changed). A new step keeps the id given when it is free (later
 * edits may use the id given either way); an agent step without a bot asks `defaultBot`; one without a place goes
 * after what feeds it. A locked step isn't changed or taken away, a connection the board would refuse isn't made, and
 * an edit that doesn't fit is left out (`skipped` counts them).
 */
export function applyWorkflowEdits<B extends WorkflowBoard>(doc: B, edits: readonly WorkflowEdit[], o: { defaultBot?: string; id?: (prefix: string) => string } = {}): { doc: B; skipped: number } | null {
  const mint = o.id ?? newId;
  let nodes = [...doc.nodes];
  let edges = [...doc.edges];
  const alias = new Map<string, string>();
  const real = (id: string) => alias.get(id) ?? id;
  const unplaced = new Set<string>();
  let skipped = 0;
  let done = 0;
  for (const e of edits) {
    const before = { nodes, edges };
    switch (e.op) {
      case 'add': {
        const given = (e.node as AgentWorkflowNode).id;
        const id = given && !nodes.some((n) => n.id === given) ? given : mint('wfn');
        if (given) alias.set(given, id);
        const raw: Record<string, unknown> = { ...e.node, id, x: e.node.x ?? 0, y: e.node.y ?? 0 };
        if (raw.kind === 'agent' && !raw.botId && o.defaultBot) raw.botId = o.defaultBot;
        const n = WorkflowNodeSchema.safeParse(raw);
        if (!n.success) break;
        nodes = [...nodes, n.data];
        if (e.node.x === undefined || e.node.y === undefined) unplaced.add(id);
        break;
      }
      case 'update': {
        const i = nodes.findIndex((n) => n.id === real(e.id));
        const cur = nodes[i];
        if (!cur || cur.locked) break;
        const { id: _id, kind: _kind, ...patch } = e.patch;
        const n = WorkflowNodeSchema.safeParse({ ...cur, ...patch, id: cur.id, kind: cur.kind });
        if (n.success) nodes = nodes.map((x, j) => (j === i ? n.data : x));
        break;
      }
      case 'remove': {
        const id = real(e.id);
        const cur = nodes.find((n) => n.id === id);
        if (!cur || cur.locked) break;
        nodes = nodes.filter((n) => n.id !== id);
        edges = edges.filter((x) => x.from !== id && x.to !== id);
        break;
      }
      case 'connect': {
        const from = real(e.from);
        const to = real(e.to);
        if (!connectionProblem(nodes, edges, from, to)) edges = [...edges, { id: mint('wfe'), from, to }];
        break;
      }
      case 'disconnect': {
        const from = real(e.from);
        const to = real(e.to);
        const left = edges.filter((x) => !(x.from === from && x.to === to));
        if (left.length !== edges.length) edges = left;
        break;
      }
    }
    if (before.nodes === nodes && before.edges === edges) skipped++;
    else done++;
  }
  for (const id of unplaced) {
    const i = nodes.findIndex((n) => n.id === id);
    if (i < 0) continue;
    unplaced.delete(id);
    const placed = nodes.filter((n) => n.id !== id && !unplaced.has(n.id));
    const feeds = edges.filter((x) => x.to === id).map((x) => placed.find((n) => n.id === x.from)).filter((n): n is WorkflowNode => !!n);
    nodes = nodes.map((n, j) => (j === i ? { ...n, ...spotFor(placed, feeds) } : n));
  }
  if (!done) return null;
  return { doc: { ...doc, nodes, edges, ...(doc.groups ? { groups: groupsOn(nodes, doc.groups) } : {}) }, skipped };
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** the ids of the entries that differ between two lists (added, taken away or changed) */
function changed<T extends { id: string }>(a: readonly T[], b: readonly T[]): Set<string> {
  const was = new Map(a.map((x) => [x.id, x]));
  const now = new Map(b.map((x) => [x.id, x]));
  const out = new Set<string>();
  for (const id of new Set([...was.keys(), ...now.keys()])) if (!same(was.get(id), now.get(id))) out.add(id);
  return out;
}

/** every step and connection id that differs between two boards */
export function touchedIds(before: WorkflowBoard, after: WorkflowBoard): Set<string> {
  return new Set([...changed(before.nodes, after.nodes), ...changed(before.edges, after.edges)]);
}

/** `current` with the entries `ids` moved from how `from` has them to how `to` has them; null when one of them isn't as `from` has it any more */
function patch<T extends { id: string }>(current: readonly T[], from: readonly T[], to: readonly T[], ids: ReadonlySet<string>): T[] | null {
  const now = new Map(current.map((x) => [x.id, x]));
  const was = new Map(from.map((x) => [x.id, x]));
  for (const id of ids) if (!same(now.get(id), was.get(id))) return null;
  const want = new Map(to.map((x) => [x.id, x]));
  const kept = current.flatMap((x) => (!ids.has(x.id) ? [x] : want.has(x.id) ? [want.get(x.id)!] : []));
  const here = new Set(kept.map((x) => x.id));
  return [...kept, ...to.filter((x) => ids.has(x.id) && !here.has(x.id))];
}

/**
 * The board now with what changed between `from` and `to` done on it (`to` → `from` takes a change back); null when a
 * step or connection that change touched has changed since. Connections left without both ends go.
 */
export function patchBoard<B extends WorkflowBoard>(current: B, from: WorkflowBoard, to: WorkflowBoard): B | null {
  const nodes = patch(current.nodes, from.nodes, to.nodes, changed(from.nodes, to.nodes));
  const edges = patch(current.edges, from.edges, to.edges, changed(from.edges, to.edges));
  if (!nodes || !edges) return null;
  const here = new Set(nodes.map((n) => n.id));
  return { ...current, nodes, edges: edges.filter((e) => here.has(e.from) && here.has(e.to)), ...(current.groups ? { groups: groupsOn(nodes, current.groups) } : {}) };
}

/** `before` with only the changes to `ids` made (what one of two hands did, when both changed the board) */
export function pickChanges(before: WorkflowBoard, after: WorkflowBoard, ids: ReadonlySet<string>): WorkflowBoard {
  const only = <T extends { id: string }>(a: readonly T[], b: readonly T[]) => patch(a, a, b, new Set([...changed(a, b)].filter((id) => ids.has(id)))) ?? [...a];
  const nodes = only(before.nodes, after.nodes);
  const here = new Set(nodes.map((n) => n.id));
  return { nodes, edges: only(before.edges, after.edges).filter((e) => here.has(e.from) && here.has(e.to)) };
}

/** The steps a change touched: each added, changed or removed, then each other step a connection to or from it was made or taken away (not one that came or went with a step). */
export function changeItems(before: WorkflowBoard, after: WorkflowBoard, name: (n: WorkflowNode) => string): WorkflowChangeItem[] {
  const was = new Map(before.nodes.map((n) => [n.id, n]));
  const now = new Map(after.nodes.map((n) => [n.id, n]));
  const items: WorkflowChangeItem[] = [];
  for (const id of changed(before.nodes, after.nodes)) {
    const n = now.get(id) ?? was.get(id)!;
    items.push({ id, kind: n.kind, name: name(n), op: !was.has(id) ? 'added' : !now.has(id) ? 'removed' : 'changed' });
  }
  const listed = new Set(items.map((i) => i.id));
  const all = [...before.edges, ...after.edges];
  for (const id of changed(before.edges, after.edges)) {
    const e = all.find((x) => x.id === id)!;
    if ([e.from, e.to].some((end) => was.has(end) !== now.has(end))) continue;
    const n = now.get(e.to) ?? now.get(e.from);
    if (!n || listed.has(n.id)) continue;
    listed.add(n.id);
    items.push({ id: n.id, kind: n.kind, name: name(n), op: 'connected' });
  }
  return items;
}

/** whether a change's step is on the board: an added one until it's undone, a removed one only once it is */
export const onBoard = (item: Pick<WorkflowChangeItem, 'op'>, undone: boolean): boolean => (undone ? item.op !== 'added' : item.op !== 'removed');
