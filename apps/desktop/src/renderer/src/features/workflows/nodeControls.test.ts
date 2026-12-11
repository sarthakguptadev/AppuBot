// @vitest-environment happy-dom
/**
 * Controls inside a step work on the board: a choice picked from a step's menu sets the step, and the board doesn't
 * take the pointer or the keys from the menu. The pointer is driven the way a browser drives it: once an element
 * captures the pointer, the release lands on it, and the click goes to the nearest element holding both ends.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Workflow } from '@appubot/protocol';

vi.mock('./workflowsClient', () => ({ saveWorkflow: vi.fn() }));

const { BoardCanvas } = await import('./Board');
const { useBoard } = await import('./useBoard');

const flow = {
  id: 'wfl_1', name: 'Morning', enabled: true, createdAt: 1, updatedAt: 1,
  nodes: [{ id: 'n_agent', kind: 'agent', x: 40, y: 40, prompt: 'Sum up my inbox', passPrevious: true, retries: 0, onFail: 'stop' }],
  edges: [],
} as unknown as Workflow;

let seen: ReturnType<typeof useBoard> | null = null;
function Harness() {
  const board = useBoard(flow);
  useEffect(() => { seen = board; });
  return createElement(BoardCanvas, {
    board, bots: [], tool: 'select', run: undefined, viewingPast: false,
    onCamera: () => undefined, onRunStep: () => undefined, onRunAll: () => undefined, onStop: () => undefined, onRetry: () => undefined, onAnswer: () => undefined,
  });
}

let captured: Element | null = null;
const commonAncestor = (a: Element, b: Element) => { let x: Element | null = a; while (x && !x.contains(b)) x = x.parentElement; return x ?? document.body; };
function press(el: Element) {
  captured = null;
  const at = { bubbles: true, cancelable: true, composed: true, button: 0, pointerId: 1, clientX: 5, clientY: 5 };
  el.dispatchEvent(new PointerEvent('pointerdown', at));
  el.dispatchEvent(new MouseEvent('mousedown', at));
  const up = captured ?? el;
  up.dispatchEvent(new PointerEvent('pointerup', at));
  up.dispatchEvent(new MouseEvent('mouseup', at));
  commonAncestor(el, up).dispatchEvent(new MouseEvent('click', { ...at, detail: 1 }));
  captured = null;
}
const byLabel = (label: string) => document.querySelector(`[aria-label="${label}"]`) as HTMLElement;
const item = (label: string) => [...document.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent?.trim() === label) as HTMLElement;
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const node = () => seen!.doc.nodes[0] as { retries: number; x: number };

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.setPointerCapture = function (this: Element) { captured = this; };
  Element.prototype.releasePointerCapture = () => undefined;
  Element.prototype.hasPointerCapture = function (this: Element) { return captured === this; };
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(Harness)); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
  seen = null;
});

describe('controls inside a step', () => {
  it('sets the step from a choice in its menu', async () => {
    expect(node().retries).toBe(0);
    await act(async () => { press(byLabel('Retries')); });
    expect(item('2')).toBeTruthy();
    await act(async () => { press(item('2')); });
    expect(node().retries).toBe(2);
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });
  it('leaves a step\'s menu its own keys', async () => {
    await act(async () => { seen!.setSelected(new Set(['n_agent'])); });
    await act(async () => { press(byLabel('Retries')); });
    const before = seen!.doc.nodes[0];
    await act(async () => { key(item('1'), 'ArrowRight'); key(item('1'), 'Backspace'); });
    expect(seen!.doc.nodes).toEqual([before]);
    expect(seen!.selected.has('n_agent')).toBe(true);
  });
  it('leaves a button inside a step its own keys', async () => {
    await act(async () => { seen!.setSelected(new Set(['n_agent'])); });
    const x = node().x;
    await act(async () => { key(byLabel('Retries'), 'ArrowRight'); key(byLabel('Retries'), 'Delete'); });
    expect(seen!.doc.nodes).toHaveLength(1);
    expect(node().x).toBe(x);
  });
});
