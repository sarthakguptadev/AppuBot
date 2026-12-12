import { describe, expect, it } from 'vitest';
import type { Message } from '@appubot/protocol';
import { WORKFLOW_TOOLS } from '@appubot/mcp-bridge/src/workflowTools';
import { chatEntries, messageText, shownMessage, undoBlocked, withNote, workingOn, type ChatCard } from './chatSession';
import { clearOfZoom, placeTools } from './chatLayout';
import { followStep } from './chatCamera';
import { matchLanes, planMove, pointAt, splitLanes } from './cursorMotion';

const msg = (id: string, role: 'user' | 'agent', parts: Message['parts'], status: Message['status'] = 'complete'): Message => ({ id, threadId: 'th', role, parts, status, via: 'desktop', createdAt: 0, updatedAt: 0 } as Message);
const b = (ids: string[]) => ({ nodes: ids.map((id) => ({ id, kind: 'wait', x: 0, y: 0, minutes: 5, retries: 0, onFail: 'stop' }) as never), edges: [] });
const card = (id: string, before: string[], after: string[], undone = false): ChatCard => ({ id, anchorId: null, items: [], undone, before: b(before), after: b(after) });

describe('the chat\'s cards', () => {
  it('can\'t be undone while a later card still in place touched the same steps', () => {
    const cards = [card('c1', ['a'], ['a', 'x']), card('c2', ['a', 'x'], ['a']), card('c3', ['a'], ['a', 'y'])];
    expect(undoBlocked(cards, 'c1')).toBe(true);
    expect(undoBlocked(cards, 'c2')).toBe(false);
    expect(undoBlocked(cards.map((c) => (c.id === 'c2' ? { ...c, undone: true } : c)), 'c1')).toBe(false);
    expect(undoBlocked(cards, 'gone')).toBe(true);
  });

  it('sit after the reply they follow, those whose reply is gone at the end', () => {
    const m = [msg('m1', 'user', [{ type: 'text', text: 'hi' }]), msg('m2', 'agent', [{ type: 'text', text: 'done' }])];
    const cards = [{ ...card('c1', [], []), anchorId: 'm2' }, { ...card('c0', [], []), anchorId: 'old' }];
    expect(chatEntries(m, cards, [{ id: 'n1', anchorId: null, model: 'X' }]).map((e) => e.key)).toEqual(['m1', 'm2', 'c1', 'c0', 'n1']);
  });

  it('say a model change once per reply, and none before the first message', () => {
    const one = withNote([], { id: 'n1', anchorId: 'm2', model: 'A' }, true);
    expect(withNote(one, { id: 'n2', anchorId: 'm2', model: 'B' }, true).map((n) => n.model)).toEqual(['B']);
    expect(withNote(one, { id: 'n3', anchorId: 'm4', model: 'C' }, true)).toHaveLength(2);
    expect(withNote([], { id: 'n1', anchorId: null, model: 'A' }, false)).toEqual([]);
  });

  it('show a message with words or files, and a reply at work by its tool', () => {
    const working = msg('m', 'agent', [{ type: 'tool_call', toolCallId: 't', title: 'mcp.appubot.get_workflow', kind: 'other', status: 'in_progress', content: [], locations: [] } as never], 'streaming');
    expect(shownMessage(working)).toBe(false);
    expect(workingOn(working)).toBe('Reading a workflow');
    expect(shownMessage(msg('f', 'agent', [], 'error'))).toBe(true);
    expect(shownMessage(msg('q', 'agent', [{ type: 'question', questionId: 'q1', question: 'Skip holidays?', options: ['Yes', 'No'] }], 'streaming'))).toBe(true);
    expect(messageText(msg('t', 'agent', [{ type: 'text', text: ' a ' }, { type: 'text', text: 'b' }]))).toBe('a \n\nb');
  });
});

describe("the bot's cursor label", () => {
  const at = (title: string, rawInput?: unknown) => workingOn(msg('m', 'agent', [{ type: 'tool_call', toolCallId: 't', title, kind: 'other', status: 'in_progress', content: [], locations: [], ...(rawInput ? { rawInput } : {}) } as never], 'streaming'));

  it('says every workflow tool the builder uses in words, never its name', () => {
    for (const name of Object.keys(WORKFLOW_TOOLS)) {
      for (const title of [`mcp.appubot.${name}`, `mcp__appubot__${name}`, `appubot_${name}`]) {
        const label = at(title);
        expect(label, title).toBeTruthy();
        expect(label, title).not.toMatch(/_|mcp|appubot/i);
        expect(label, title).not.toBe('Working on the workflow');
      }
    }
  });

  it('says what an edit does to the board', () => {
    expect(at('mcp.appubot.edit_workflow', { workflow_id: 'w', edits: [{ op: 'add', node: { kind: 'prompt' } }] })).toBe('Adding a step');
    expect(at('mcp.appubot.edit_workflow', { workflow_id: 'w', edits: [{ op: 'connect', from: 'a', to: 'b' }] })).toBe('Connecting steps');
    expect(at('mcp.appubot.run_workflow', { workflow_id: 'w' })).toBe('Running a workflow');
  });

  it('falls back to plain words for a tool it has none for', () => {
    expect(at('mcp.appubot.some_new_tool')).toBe('Working on the workflow');
    expect(at('mcp__linear__create_issue')).toBe('Working on the workflow');
    expect(at('')).toBe('Working on the workflow');
  });
});

describe('making room for the chat', () => {
  const area = { left: 0, right: 1200, width: 1200 };
  it('leaves the tools where they are when the panel clears them', () => {
    expect(placeTools(area, 300, 220, { left: 900, right: 1190, covers: true })).toEqual({ shift: 0, lifted: false });
  });
  it('moves them into the room between the zoom bar and the panel', () => {
    expect(placeTools(area, 300, 220, { left: 700, right: 1190, covers: true })).toEqual({ shift: Math.round((230 + 690) / 2 - 600), lifted: false });
  });
  it('lifts the panel when there is no room', () => {
    expect(placeTools({ left: 0, right: 700, width: 700 }, 300, 220, { left: 310, right: 690, covers: true })).toEqual({ shift: 0, lifted: true });
  });
  it('keeps the tools clear of the zoom bar', () => {
    expect(clearOfZoom({ shift: 0, lifted: false }, area, 300, 220, { left: 900, right: 1190, covers: false })).toEqual({ shift: 0, lifted: false });
    expect(clearOfZoom({ shift: 0, lifted: false }, area, 300, 480, { left: 900, right: 1190, covers: false })).toEqual({ shift: 40, lifted: false });
  });
  it('lifts the minimised panel at the smallest window and moves the tools off the zoom bar', () => {
    const narrow = { left: 52, right: 956, width: 904 };
    const card = { left: 727, right: 946, covers: false };
    const p = placeTools(narrow, 472, 309, card);
    expect(p).toEqual({ shift: 0, lifted: true });
    expect(clearOfZoom(p, narrow, 472, 309, card)).toEqual({ shift: 51, lifted: true });
  });
});

describe('the camera following the builder', () => {
  const view = { w: 1000, h: 800 };
  it('stays while the step is in the middle three quarters', () => {
    expect(followStep(view, { x: 800, y: 400 }, 16, false)).toEqual({ dx: 0, dy: 0, centring: false });
  });
  it('eases toward centring it once it leaves, and carries on until centred', () => {
    const s = followStep(view, { x: 900, y: 400 }, 180, false);
    expect(s.centring).toBe(true);
    expect(s.dx).toBeCloseTo(-400 * (1 - Math.exp(-1)), 5);
    expect(followStep(view, { x: 800, y: 400 }, 16, true).centring).toBe(true);
    expect(followStep(view, { x: 900, y: 400 }, 16, false, true).dx).toBe(-400);
  });
});

describe('the builder\'s cursor', () => {
  it('moves from start to end, longer for farther, softly at both ends', () => {
    const m = planMove({ x: 0, y: 0 }, { x: 300, y: 0 })!;
    expect(pointAt(m, 0)).toEqual({ x: 0, y: 0 });
    expect(pointAt(m, m.ms)).toEqual({ x: 300, y: 0 });
    expect(pointAt(m, m.ms * 0.05).x).toBeLessThan(3);
    expect(planMove({ x: 0, y: 0 }, { x: 1000, y: 0 })!.ms).toBeGreaterThan(m.ms);
    expect(planMove({ x: 1, y: 1 }, { x: 1.2, y: 1 })).toBeNull();
  });
  it('splits far-apart steps into lanes at the widest gaps and gives each cursor the nearest', () => {
    const at: Record<string, { x: number; y: number }> = { a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, c: { x: 2000, y: 0 }, d: { x: 2050, y: 0 } };
    const lanes = splitLanes(['c', 'a', 'd', 'b', 'gone'], (id) => at[id], 2);
    expect(lanes).toEqual([['a', 'b'], ['c', 'd', 'gone']]);
    const centre = (l: readonly string[]) => at[l[0]!];
    expect(matchLanes(lanes, centre, [{ x: 2100, y: 0 }, { x: 0, y: 0 }])).toEqual([['c', 'd', 'gone'], ['a', 'b']]);
  });
});

describe('the chat\'s draft', () => {
  it('is kept per workflow, and goes with a blank workflow saved under a new id', async () => {
    const { keptFor, moveKept } = await import('./chatSession');
    keptFor('wfl_x').draft = { text: 'add a step', files: [] };
    expect(keptFor('wfl_y').draft.text).toBe('');
    expect(keptFor('wfl_x').draft.text).toBe('add a step');
    keptFor('wfl_blank').open = true;
    keptFor('wfl_blank').draft = { text: 'half typed', files: [] };
    moveKept('wfl_blank', 'wfl_saved');
    expect(keptFor('wfl_saved').draft.text).toBe('half typed');
    expect(keptFor('wfl_saved').open).toBe(true);
  });
});
