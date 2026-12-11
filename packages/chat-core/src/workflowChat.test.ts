import { describe, expect, it } from 'vitest';
import { WorkflowNodeSchema, type WorkflowEdge, type WorkflowNode } from '@appubot/protocol';
import { applyWorkflowEdits, changeItems, onBoard, patchBoard, pickChanges, touchedIds, workflowChatPreface } from './workflowChat';

const node = (n: Record<string, unknown>): WorkflowNode => WorkflowNodeSchema.parse(n);
const edge = (from: string, to: string): WorkflowEdge => ({ id: `${from}-${to}`, from, to });
const ids = (prefix: string) => { let n = 0; return () => `${prefix}${++n}`; };
const board = () => ({
  nodes: [node({ id: 't', kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } }), node({ id: 'a', kind: 'agent', x: 400, y: 0, botId: 'b1', task: 'Find it' })],
  edges: [edge('t', 'a')],
  groups: [],
});
const name = (n: WorkflowNode) => n.name ?? n.kind;

describe('a bot changing a board', () => {
  it('adds a step under the id it gave, asks the default bot, places it after what feeds it and connects it', () => {
    const next = ids('x');
    const r = applyWorkflowEdits(board(), [{ op: 'add', node: { id: 'sum', kind: 'agent', task: 'Sum up' } as never }, { op: 'connect', from: 'a', to: 'sum' }], { defaultBot: 'b2', id: next })!;
    const added = r.doc.nodes.find((n) => n.id === 'sum')!;
    expect(added).toMatchObject({ kind: 'agent', botId: 'b2' });
    expect(added.x).toBeGreaterThan(400 + 300);
    expect(added.y).toBe(0);
    expect(r.doc.edges.map((e) => [e.from, e.to])).toContainEqual(['a', 'sum']);
    expect(r.skipped).toBe(0);
  });

  it('gives a new id when the one given is taken, and later edits follow it', () => {
    const r = applyWorkflowEdits(board(), [{ op: 'add', node: { id: 'a', kind: 'wait', minutes: 3 } as never }, { op: 'connect', from: 't', to: 'a' }], { id: ids('n') })!;
    expect(r.doc.nodes.map((n) => n.id)).toEqual(['t', 'a', 'n1']);
    expect(r.doc.edges.map((e) => [e.from, e.to])).toContainEqual(['t', 'n1']);
  });

  it('changes fields but not the id or kind, leaves a locked step alone and refuses a connection the board would', () => {
    const b = board();
    b.nodes[1] = { ...b.nodes[1]!, locked: true };
    const r = applyWorkflowEdits(b, [
      { op: 'update', id: 't', patch: { name: 'Start', kind: 'agent', id: 'zz' } },
      { op: 'update', id: 'a', patch: { task: 'Nope' } },
      { op: 'remove', id: 'a' },
      { op: 'connect', from: 'a', to: 't' },
    ])!;
    expect(r.doc.nodes[0]).toMatchObject({ id: 't', kind: 'trigger', name: 'Start' });
    expect(r.doc.nodes[1]).toMatchObject({ id: 'a', task: 'Find it' });
    expect(r.skipped).toBe(3);
  });

  it('takes a step away with its connections, and says when nothing changed', () => {
    const r = applyWorkflowEdits(board(), [{ op: 'remove', id: 'a' }])!;
    expect(r.doc.nodes.map((n) => n.id)).toEqual(['t']);
    expect(r.doc.edges).toEqual([]);
    expect(applyWorkflowEdits(board(), [{ op: 'remove', id: 'ghost' }, { op: 'disconnect', from: 'a', to: 't' }])).toBeNull();
  });
});

describe('what a turn changed', () => {
  const before = board();
  const after = applyWorkflowEdits(before, [
    { op: 'add', node: { id: 'w', kind: 'wait', minutes: 5 } as never },
    { op: 'connect', from: 'a', to: 'w' },
    { op: 'update', id: 'a', patch: { name: 'Finder' } },
  ], { id: ids('e') })!.doc;

  it('lists each step added, changed or removed, then the steps only connected', () => {
    expect(changeItems(before, after, name).map((i) => [i.id, i.op])).toEqual([['a', 'changed'], ['w', 'added']]);
    const linked = { ...before, edges: [] };
    expect(changeItems(linked, before, name)).toEqual([{ id: 'a', kind: 'agent', name: 'agent', op: 'connected' }]);
    const gone = { ...before, nodes: [before.nodes[0]!], edges: [] };
    expect(changeItems(before, gone, name).map((i) => i.op)).toEqual(['removed']);
  });

  it('picks the bot\'s part out of everything that changed', () => {
    const mine = { ...after, nodes: after.nodes.map((n) => (n.id === 't' ? { ...n, name: 'By hand' } : n)) };
    const bots = pickChanges(before, mine, new Set([...touchedIds(before, mine)].filter((x) => x !== 't')));
    expect(bots.nodes.find((n) => n.id === 't')!.name).toBeUndefined();
    expect(changeItems(before, bots, name).map((i) => i.id)).toEqual(['a', 'w']);
  });

  it('is undone and redone on the board as it is now, unless one of its steps changed since', () => {
    const now = { ...after, nodes: [...after.nodes, node({ id: 'other', kind: 'prompt', x: 0, y: 400, text: 'hi' })] };
    const undone = patchBoard(now, after, before)!;
    expect(undone.nodes.map((n) => n.id)).toEqual(['t', 'a', 'other']);
    expect(undone.nodes[1]!.name).toBeUndefined();
    expect(undone.edges.map((e) => e.id)).toEqual(['t-a']);
    expect(patchBoard(undone, before, after)!.nodes.map((n) => n.id)).toEqual(['t', 'a', 'other', 'w']);
    const edited = { ...now, nodes: now.nodes.map((n) => (n.id === 'w' ? { ...n, name: 'Later' } : n)) };
    expect(patchBoard(edited, after, before)).toBeNull();
  });

  it('knows which steps are on the board', () => {
    expect(onBoard({ op: 'added' }, false)).toBe(true);
    expect(onBoard({ op: 'added' }, true)).toBe(false);
    expect(onBoard({ op: 'removed' }, false)).toBe(false);
    expect(onBoard({ op: 'removed' }, true)).toBe(true);
  });
});

describe('what the chat\'s bot is told', () => {
  it('names the workflow, its id and the steps picked', () => {
    const text = workflowChatPreface({ id: 'wfl_1', workflow: 'Brief', steps: [{ id: 'a', kind: 'agent', name: 'Find' }] });
    expect(text).toContain('"Brief", id wfl_1');
    expect(text).toContain('edit_workflow');
    expect(text).toContain('a ("Find")');
    expect(workflowChatPreface({ id: 'wfl_1', workflow: 'Brief', steps: [] })).toContain('no step');
  });
});
