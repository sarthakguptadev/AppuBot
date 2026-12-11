import { describe, expect, it } from 'vitest';
import { WorkflowNodeSchema, type WorkflowEdge, type WorkflowNode } from '@appubot/protocol';
import { copyText, duplicate, group, guidesFor, insertOnEdge, paste, readClip, readingOrder, removeNodes, reorder, resetSize, resizeTo, search, snippet, toggleLock, ungroup, unlockAll, type BoardDoc } from './boardOps';
import { newNote, newShape, newText } from './annotations';
import { nodeSize } from '@appubot/chat-core';
import { TIDY_COLUMN_GAP, snap } from './geometry';

const node = (id: string, kind: WorkflowNode['kind'], x: number, y: number, extra: Record<string, unknown> = {}): WorkflowNode => WorkflowNodeSchema.parse({ id, kind, x, y, ...extra });
const edge = (from: string, to: string): WorkflowEdge => ({ id: `${from}-${to}`, from, to });
const doc = (): BoardDoc => ({
  nodes: [node('t', 'trigger', 0, 0, { trigger: { type: 'manual' } }), node('a', 'agent', 400, 0, { name: 'Find', task: 'Find unpaid invoices' }), node('o', 'output', 800, 0, { title: 'Sent' })],
  edges: [edge('t', 'a'), edge('a', 'o')],
  groups: [{ id: 'g', name: '', ids: ['a', 'o'] }],
  annotations: [],
  strokes: [],
});

describe('board commands', () => {
  it('removes steps with the connections and group places they had', () => {
    const d = removeNodes(doc(), new Set(['o']));
    expect(d.nodes.map((n) => n.id)).toEqual(['t', 'a']);
    expect(d.edges).toEqual([edge('t', 'a')]);
    expect(d.groups).toEqual([{ id: 'g', name: '', ids: ['a'] }]);
  });
  it('duplicates 32px off with the links between the copies, unlocked and renamed', () => {
    const start = toggleLock(doc(), ['a']);
    const { doc: d, ids } = duplicate(start, ['a', 'o'], (n) => `${n} copy`);
    const copies = d.nodes.filter((n) => ids.includes(n.id));
    expect(copies.map((n) => [n.x, n.y, n.name, n.locked])).toEqual([[432, 32, 'Find copy', undefined], [832, 32, undefined, undefined]]);
    expect(d.edges.filter((e) => ids.includes(e.from) && ids.includes(e.to))).toHaveLength(1);
  });
  it('copies to text and pastes at a point, or 32px off', () => {
    const clip = readClip(copyText(doc(), ['a', 'o']))!;
    expect(clip.nodes).toHaveLength(2);
    expect(clip.edges).toHaveLength(1);
    expect(readClip('just words')).toBeNull();
    const at = paste(doc(), clip, { x: 100, y: 200 });
    expect(at.doc.nodes.filter((n) => at.ids.includes(n.id)).map((n) => [n.x, n.y])).toEqual([[104, 200], [504, 200]]);
    const off = paste(doc(), clip);
    expect(off.doc.nodes.filter((n) => off.ids.includes(n.id))[0]).toMatchObject({ x: 432, y: 32 });
  });
  it('groups two or more steps (taking them out of other groups) and ungroups', () => {
    expect(group(doc(), ['t'])).toBeNull();
    const g = group(doc(), ['t', 'a'])!;
    expect(g.doc.groups).toEqual([{ id: 'g', name: '', ids: ['o'] }, { id: g.id, name: '', ids: ['t', 'a'] }]);
    expect(ungroup(g.doc, ['t'])!.groups).toEqual([{ id: 'g', name: '', ids: ['o'] }]);
    expect(ungroup(doc(), ['t'])).toBeNull();
  });
  it('locks all unless all are locked, and unlocks everything', () => {
    const one = toggleLock(doc(), ['a']);
    expect(toggleLock(one, ['a', 'o']).nodes.filter((n) => n.locked).map((n) => n.id)).toEqual(['a', 'o']);
    expect(toggleLock(toggleLock(one, ['a', 'o']), ['a', 'o']).nodes.some((n) => n.locked)).toBe(false);
    expect(unlockAll(one).nodes.some((n) => n.locked)).toBe(false);
  });
  it('brings to front, sends to back, resets and bounds a size', () => {
    expect(reorder(doc(), ['t'], 'front').nodes.map((n) => n.id)).toEqual(['a', 'o', 't']);
    expect(reorder(doc(), ['o'], 'back').nodes.map((n) => n.id)).toEqual(['o', 't', 'a']);
    const big = { ...doc(), nodes: doc().nodes.map((n) => (n.id === 'a' ? { ...n, w: 500, h: 400 } : n)) };
    expect(resetSize(big, ['a']).nodes[1]).not.toHaveProperty('w');
    expect(resizeTo(doc().nodes[1]!, 9999, 3)).toEqual({ w: 720, h: 160 });
    expect(resizeTo(doc().nodes[2]!, 301, 999)).toEqual({ w: 304 });
  });
  it('puts a step into a connection and moves what follows when there is no room', () => {
    const w = node('w', 'wait', 0, 0);
    const d = insertOnEdge(doc(), 'a-o', w)!;
    const placed = d.nodes.find((n) => n.id === 'w')!;
    const x = snap(400 + nodeSize(doc().nodes[1]!).w + TIDY_COLUMN_GAP);
    expect(placed.x).toBe(x);
    expect(d.nodes.find((n) => n.id === 'o')!.x).toBeGreaterThanOrEqual(x + nodeSize(w).w + TIDY_COLUMN_GAP);
    expect(d.edges.map((e) => [e.from, e.to])).toEqual([['t', 'a'], ['a', 'w'], ['w', 'o']]);
    expect(insertOnEdge(doc(), 'a-o', node('p', 'prompt', 0, 0))).toBeNull();
  });
  it('snaps a dragged box to a near edge or centre and draws the guide', () => {
    const g = guidesFor({ x: 104, y: 300, w: 100, h: 50 }, [{ x: 100, y: 0, w: 200, h: 80 }]);
    expect(g.dx).toBe(-4);
    expect(g.lines[0]).toMatchObject({ axis: 'x', at: 100 });
    expect(guidesFor({ x: 150, y: 300, w: 10, h: 10 }, [{ x: 0, y: 0, w: 10, h: 10 }])).toEqual({ dx: 0, dy: 0, lines: [] });
  });
  it('finds steps by name, text or result, in reading order', () => {
    expect(search(doc(), 'unpaid').map((n) => n.id)).toEqual(['a']);
    expect(search(doc(), 'sent').map((n) => n.id)).toEqual(['o']);
    expect(search(doc(), 'acme', (id) => (id === 't' ? 'Acme Labs' : undefined)).map((n) => n.id)).toEqual(['t']);
    expect(readingOrder([...doc().nodes].reverse()).map((n) => n.id)).toEqual(['t', 'a', 'o']);
  });
  it('finds notes, text and shapes and a condition\'s rule, with the text each was found in', () => {
    const d: BoardDoc = {
      ...doc(),
      nodes: [...doc().nodes, node('c', 'condition', 1200, 0, { rule: 'The invoice is overdue' })],
      annotations: [
        { ...newNote({ x: 0, y: -400 }, 'yellow'), id: 'n', text: 'Ask finance about overdue ones' },
        { ...newText({ x: 400, y: -300 }), id: 'x', text: 'Invoices' },
        { ...newShape({ x: 800, y: -300 }, 'diamond', 'ink'), id: 's', text: 'Overdue?' },
      ],
    };
    const kind = (k: string) => ({ note: 'Note', text: 'Text', shape: 'Shape', condition: 'Condition' })[k] ?? k;
    expect(search(d, 'overdue', undefined, kind).map((h) => [h.id, h.kind, h.text])).toEqual([
      ['n', 'note', 'Ask finance about overdue ones'], ['s', 'shape', 'Overdue?'], ['c', 'condition', 'The invoice is overdue'],
    ]);
    expect(search(d, 'note', undefined, kind).map((h) => h.id)).toEqual(['n']);
    expect(search(d, 'invoices', undefined, kind).find((h) => h.id === 'a')).toEqual({ id: 'a', kind: 'agent', name: 'Find', text: 'Find unpaid invoices' });
    expect(snippet('one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen', 'twelve')).toBe('…n eight nine ten eleven twelve thirteen fourteen fifteen sixteen');
    expect(snippet('short', 'nothing')).toBe('short');
  });
});
