// @vitest-environment happy-dom
/**
 * The drawing tools on the board (the pointer held by the layer it went down on, as a captured pointer is): a note placed with a click (and the tool put down after), a line drawn and erased,
 * text placed at once, Escape putting a tool down, and marks deleted and undone with the board's own history.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Workflow } from '@appubot/protocol';
import type { Tool } from './Board';

vi.mock('./workflowsClient', () => ({ saveWorkflow: vi.fn(), saveBoard: vi.fn(async () => ({ ok: false, why: 'refused' })), keepWorkflow: vi.fn() }));

const { BoardCanvas } = await import('./Board');
const { useBoard } = await import('./useBoard');
const { forgetBoardSyncs } = await import('./boardSync');
const { setToolStyle } = await import('./toolStyle');

const flow = { id: 'wfl_1', name: 'Morning', enabled: true, createdAt: 1, updatedAt: 1, nodes: [], edges: [], groups: [], annotations: [], strokes: [] } as unknown as Workflow;

let seen: ReturnType<typeof useBoard> | null = null;
let tool: Tool = 'select';
let pick: (t: Tool) => void = () => undefined;
let locked = false;
function Harness() {
  const board = useBoard(flow);
  const [t, setT] = useState<Tool>('select');
  useEffect(() => { seen = board; tool = t; pick = setT; });
  return createElement(BoardCanvas, {
    board, bots: [], tool: t, onTool: setT, run: undefined, viewingPast: false, readOnly: locked,
    onCamera: () => undefined, onRunStep: () => undefined, onRunAll: () => undefined, onStop: () => undefined, onRetry: () => undefined, onAnswer: () => undefined,
  });
}

const at = (x: number, y: number) => ({ bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y });
const capture = () => document.querySelector('.wf-capture') as HTMLElement;
const stage = () => document.querySelector('.wf-stage') as HTMLElement;
const key = (el: Element, k: string, o: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
async function use(t: Tool) { await act(async () => { pick(t); }); }
async function drag(points: [number, number][]) {
  const el = capture();
  await act(async () => { el.dispatchEvent(new PointerEvent('pointerdown', at(...points[0]!))); });
  for (const p of points.slice(1)) await act(async () => { el.dispatchEvent(new PointerEvent('pointermove', at(...p))); });
  await act(async () => { el.dispatchEvent(new PointerEvent('pointerup', at(...points.at(-1)!))); });
}

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  forgetBoardSyncs();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.setPointerCapture = () => undefined;
  Element.prototype.releasePointerCapture = () => undefined;
  setToolStyle({ draw: 'pen', ink: 'ink', note: 'yellow', shape: 'rect', fill: 'ink' });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(Harness)); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  seen = null;
  locked = false;
});

describe('the drawing tools', () => {
  it('places a note with a click, picks it and puts the tool down', async () => {
    await use('note');
    expect(capture()).toBeTruthy();
    await drag([[300, 300]]);
    expect(seen!.doc.annotations).toHaveLength(1);
    const n = seen!.doc.annotations[0]!;
    expect(n).toMatchObject({ kind: 'note', tone: 'yellow', w: 240, h: 240 });
    expect(seen!.selected.has(n.id)).toBe(true);
    expect(document.activeElement).toBe(document.querySelector(`[data-mark="${n.id}"] textarea`));
    expect(tool).toBe('select');
    expect(capture()).toBeNull();
    await act(async () => { seen!.undo(); });
    expect(seen!.doc.annotations).toHaveLength(0);
  });

  it('draws a line, then the eraser takes it whole in one undo step', async () => {
    await use('draw');
    await drag([[100, 100], [140, 120], [180, 100]]);
    expect(seen!.doc.strokes).toHaveLength(1);
    expect(seen!.doc.strokes[0]).toMatchObject({ pen: 'pen', tone: 'ink' });
    expect(seen!.doc.strokes[0]!.points.length).toBe(6);
    setToolStyle({ draw: 'eraser' });
    await drag([[140, 80], [140, 160]]);
    expect(seen!.doc.strokes).toHaveLength(0);
    await act(async () => { seen!.undo(); });
    expect(seen!.doc.strokes).toHaveLength(1);
  });

  it('places a shape of its own size on a plain click', async () => {
    setToolStyle({ shape: 'diamond', fill: 'teal' });
    await use('shape');
    await drag([[200, 200]]);
    expect(seen!.doc.annotations[0]).toMatchObject({ kind: 'shape', shape: 'diamond', tone: 'teal', w: 160, h: 160 });
    expect(tool).toBe('select');
  });

  it('places text at once and goes back to Select', async () => {
    await use('text');
    expect(seen!.doc.annotations[0]).toMatchObject({ kind: 'text', size: 14 });
    expect(tool).toBe('select');
  });

  it('puts a tool down with Escape', async () => {
    await use('draw');
    await act(async () => { key(stage(), 'Escape'); });
    expect(tool).toBe('select');
  });

  it('deletes a picked mark with Backspace, but not a locked one', async () => {
    await use('note');
    await drag([[300, 300]]);
    const id = seen!.doc.annotations[0]!.id;
    (document.activeElement as HTMLElement | null)?.blur();
    await act(async () => { key(stage(), 'L', { ctrlKey: true, shiftKey: true }); });
    expect(seen!.doc.annotations[0]!.locked).toBe(true);
    await act(async () => { key(stage(), 'Backspace'); });
    expect(seen!.doc.annotations).toHaveLength(1);
    await act(async () => { key(stage(), 'L', { ctrlKey: true, shiftKey: true }); });
    await act(async () => { key(stage(), 'Backspace'); });
    expect(seen!.doc.annotations.find((a) => a.id === id)).toBeUndefined();
    expect(seen!.selected.has(id)).toBe(false);
  });

  it('adds and changes nothing on a locked board', async () => {
    await use('note');
    await drag([[300, 300]]);
    const id = seen!.doc.annotations[0]!.id;
    (document.activeElement as HTMLElement | null)?.blur();
    locked = true;
    await act(async () => { root.render(createElement(Harness)); });
    expect(seen!.selected.has(id)).toBe(true);
    expect((document.querySelector(`[data-mark="${id}"] textarea`) as HTMLTextAreaElement).readOnly).toBe(true);
    await act(async () => { key(stage(), 'Backspace'); });
    expect(seen!.doc.annotations).toHaveLength(1);
    await use('note');
    expect(capture()).toBeNull();
  });
});
