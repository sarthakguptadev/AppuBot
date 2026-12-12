/**
 * A board edited in two places at once (this window and the computer: another window, the phone, the chat's bot):
 * the two are put together step by step and setting by setting, the undo steps keep what came from outside, and the
 * saves go one at a time from the copy they were made from, holding the board here when the connection is gone.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Workflow, WorkflowNode } from '@appubot/protocol';

vi.mock('./workflowsClient', () => ({ saveBoard: vi.fn(), keepWorkflow: vi.fn() }));

const { mergeBoards, rebaseHistory } = await import('./boardMerge');
const { BoardSync } = await import('./boardSync');
const { undoOf, record } = await import('./useBoard');
type BoardDoc = import('./boardOps').BoardDoc;
type BoardSaved = import('./boardSync').BoardSaved;

const step = (id: string, x = 0, text = id): WorkflowNode => ({ id, kind: 'prompt', x, y: 0, text } as WorkflowNode);
const board = (nodes: WorkflowNode[], edges: [string, string][] = []): BoardDoc => ({ nodes, edges: edges.map(([from, to]) => ({ id: `e_${from}_${to}`, from, to })), groups: [], annotations: [], strokes: [] });
const flow = (doc: BoardDoc, updatedAt: number): Workflow => ({ id: 'wfl_1', name: 'W', enabled: true, createdAt: 1, updatedAt, ...doc });
const ids = (d: BoardDoc) => d.nodes.map((n) => n.id);
const node = (d: BoardDoc, id: string) => d.nodes.find((n) => n.id === id) as (WorkflowNode & { text: string }) | undefined;

describe('putting two copies of a board together', () => {
  const base = board([step('a'), step('b')], [['a', 'b']]);

  it('keeps a step added outside and a step moved here', () => {
    const here = { ...base, nodes: [step('a', 80), step('b')] };
    const there = { ...base, nodes: [...base.nodes, step('c')] };
    const out = mergeBoards(base, here, there, 'here');
    expect(ids(out)).toEqual(['a', 'b', 'c']);
    expect(node(out, 'a')!.x).toBe(80);
  });

  it('puts one step together setting by setting, and lets the preferred side have a setting both changed', () => {
    const here = { ...base, nodes: [step('a', 80), step('b', 0, 'mine')] };
    const there = { ...base, nodes: [step('a', 0, 'new words'), step('b', 0, 'outside')] };
    const out = mergeBoards(base, here, there, 'here');
    expect(node(out, 'a')).toMatchObject({ x: 80, text: 'new words' });
    expect(node(out, 'b')!.text).toBe('mine');
    expect(node(mergeBoards(base, here, there, 'there'), 'b')!.text).toBe('outside');
  });

  it('drops a step removed on one side and untouched on the other (and its connections), but keeps one the other side changed', () => {
    const here = board([step('a')]);
    expect(mergeBoards(base, here, base, 'here')).toBe(here);
    const there = board([step('a'), step('b', 0, 'edited')], [['a', 'b']]);
    const out = mergeBoards(base, here, there, 'here');
    expect(ids(out)).toEqual(['a', 'b']);
    const gone = mergeBoards(base, board([step('a', 40), step('b')], [['a', 'b']]), board([step('a')]), 'here');
    expect(ids(gone)).toEqual(['a']);
    expect(gone.edges).toEqual([]);
  });
});

describe('undo after a change from outside', () => {
  it('takes back only what was done here, keeping the steps that came from outside', () => {
    const d0 = board([step('a')]);
    const d1 = board([step('a', 120)]);
    let h = record({ past: [], future: [] }, d0);
    const outside = board([step('a', 120), step('bot')]);
    h = { past: rebaseHistory(h.past, d1, outside), future: rebaseHistory(h.future, d1, outside) };
    const r = undoOf(h, outside)!;
    expect(ids(r.doc)).toEqual(['a', 'bot']);
    expect(node(r.doc, 'a')!.x).toBe(0);
  });
});

describe('a board\'s saves', () => {
  const start = board([step('a')]);
  const make = (answers: ((doc: BoardDoc, base: number) => BoardSaved | Promise<BoardSaved>)[]) => {
    const sent: { doc: BoardDoc; base: number }[] = [];
    const kept: Workflow[] = [];
    const send = vi.fn(async (_id: string, doc: BoardDoc, base: number) => { sent.push({ doc, base }); return answers.shift()!(doc, base); });
    const s = new BoardSync('wfl_1', flow(start, 10), { send, keep: (w) => kept.push(w) });
    return { s, sent, kept };
  };
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('go one at a time, from the copy each was made from, the newest board each time', async () => {
    let release!: () => void;
    const { s, sent } = make([
      (doc) => new Promise((r) => { release = () => r({ ok: true, w: flow(doc, 11) }); }),
      (doc, base) => ({ ok: true, w: flow(doc, base + 1) }),
    ]);
    s.edit(board([step('a', 8)]));
    s.save();
    s.edit(board([step('a', 16)]));
    s.save();
    s.edit(board([step('a', 24)]));
    s.save();
    expect(sent).toHaveLength(1);
    release();
    await s.settled();
    expect(sent.map((x) => [node(x.doc, 'a')!.x, x.base])).toEqual([[8, 10], [24, 11]]);
    expect(s.state).toBe('saved');
    expect(s.rev).toBe(12);
  });

  it('put a newer copy together with the board here and save again from it', async () => {
    const outside = flow(board([step('a'), step('bot')]), 20);
    const { s, sent } = make([() => ({ ok: false, why: 'conflict', w: outside }), (doc, base) => ({ ok: true, w: flow(doc, base + 1) })]);
    const heard: string[][] = [];
    s.listen({ outside: (o) => heard.push(ids(o.doc)) });
    s.edit(board([step('a', 40)]));
    s.save();
    await s.settled();
    expect(sent[1]!.base).toBe(20);
    expect(ids(sent[1]!.doc)).toEqual(['a', 'bot']);
    expect(node(sent[1]!.doc, 'a')!.x).toBe(40);
    expect(heard).toEqual([['a', 'bot']]);
  });

  it('ignore their own copy coming back and any older one', async () => {
    const { s } = make([(doc) => ({ ok: true, w: flow(doc, 11) })]);
    const heard = vi.fn();
    s.listen({ outside: heard });
    s.edit(board([step('a', 8)]));
    s.save();
    s.seen(flow(board([step('a', 8)]), 11));
    await s.settled();
    s.seen(flow(start, 9));
    expect(heard).not.toHaveBeenCalled();
    expect(node(s.doc, 'a')!.x).toBe(8);
  });

  it('keep the board here while the connection is gone, put a copy read meanwhile together with it, and save it on Try again', async () => {
    const { s, sent } = make([() => ({ ok: false, why: 'offline' }), (doc, base) => ({ ok: true, w: flow(doc, base + 1) })]);
    s.edit(board([step('a', 64)]));
    s.save();
    await tick();
    expect(s.state).toBe('offline');
    s.seen(flow(board([step('a'), step('phone')]), 30));
    expect(ids(s.doc)).toEqual(['a', 'phone']);
    expect(node(s.doc, 'a')!.x).toBe(64);
    s.retry();
    await s.settled();
    expect(s.state).toBe('saved');
    expect(sent[1]!.base).toBe(30);
    expect(node(sent[1]!.doc, 'a')!.x).toBe(64);
  });
});
