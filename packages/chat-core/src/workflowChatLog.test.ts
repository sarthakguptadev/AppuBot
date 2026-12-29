import { describe, expect, it } from 'vitest';
import type { Message, WorkflowNode } from '@appubot/protocol';
import { workflowChatEntries, workflowTurnCard, workflowUndoBlocked, workflowWorkingOn } from './workflowChatLog';

const step = (id: string, minutes = 5): WorkflowNode => ({ id, kind: 'wait', x: 0, y: 0, minutes, retries: 0, onFail: 'stop' }) as never;
const board = (...nodes: WorkflowNode[]) => ({ nodes, edges: [] });
const name = (n: WorkflowNode) => n.id;

describe("a workflow chat's turn", () => {
  it('becomes a card of what the bot changed, someone else\'s edits left out', () => {
    const turn = { before: board(step('a'), step('b')), others: new Set(['b']) };
    const card = workflowTurnCard(turn, board(step('a', 10), step('b', 60), step('c')), { id: 'c1', anchorId: 'm1', name })!;
    expect(card.items.map((i) => [i.op, i.id])).toEqual([['changed', 'a'], ['added', 'c']]);
    expect(card.after.nodes.find((n) => n.id === 'b')).toEqual(step('b'));
    expect(workflowUndoBlocked([card], 'c1')).toBe(false);
  });

  it('leaves no card when the bot changed nothing', () => {
    const turn = { before: board(step('a')), others: new Set(['a']) };
    expect(workflowTurnCard(turn, board(step('a', 10)), { id: 'c1', anchorId: null, name })).toBeUndefined();
    expect(workflowTurnCard({ ...turn, others: new Set() }, board(step('a')), { id: 'c1', anchorId: null, name })).toBeUndefined();
  });

  it('sits after the reply it followed', () => {
    const m = [{ id: 'm1' }, { id: 'm2' }] as Message[];
    const card = { id: 'c1', anchorId: 'm1', items: [], undone: false, before: board(), after: board() };
    expect(workflowChatEntries(m, [card], []).map((e) => e.key)).toEqual(['m1', 'c1', 'm2']);
  });

  it('says a tool with no words of its own in the words given', () => {
    const at = (title: string) => ({ parts: [{ type: 'tool_call', toolCallId: 't', title, kind: 'other', status: 'in_progress', content: [], locations: [] }] }) as never;
    expect(workflowWorkingOn(at('mcp.appubot.some_new_tool'), 'Working on it')).toBe('Working on it');
    expect(workflowWorkingOn(at('mcp.appubot.get_workflow'), 'Working on it')).toBe('Reading a workflow');
    expect(workflowWorkingOn(undefined, 'Working on it')).toBeUndefined();
  });
});
