// @vitest-environment happy-dom
/** The bars at the bottom of the board: the tools move off the zoom bar when that one grows, not only when they do. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';

MotionGlobalConfig.skipAnimations = true;
const rpc = vi.hoisted(() => vi.fn(async (m: string) => (m === 'workflows.list' ? [] : undefined)));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', connectionRole: () => 'owner', rpc }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY } = await import('./workflowsClient');
const { WorkflowsView, forgetWorkflowSession } = await import('./WorkflowsView');
const { lastKey } = await import('./lastWorkflow');

const watchers = new Set<{ seen: Set<Element>; tell: () => void }>();
class Sizes {
  private w = { seen: new Set<Element>(), tell: () => this.fn([] as never, this as never) };
  constructor(private fn: ResizeObserverCallback) { watchers.add(this.w); }
  observe(el: Element) { this.w.seen.add(el); }
  unobserve(el: Element) { this.w.seen.delete(el); }
  disconnect() { watchers.delete(this.w); }
}
let zoomWidth: number;
const box = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 40, height: 40, x: left, y: 0 }) as DOMRect;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('ResizeObserver', Sizes);
  zoomWidth = 210;
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) { return this.hasAttribute('data-wf-tools') ? 380 : 0; });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute('data-wf-zoom')) return box(8, zoomWidth);
    return this.classList.contains('wf-chat') ? box(490, 170) : box(0, 670);
  });
  localStorage.clear();
  forgetWorkflowSession();
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('the zoom bar growing by a button moves the tools off it', async () => {
  const w = { id: 'w1', name: 'One', enabled: true, nodes: [{ id: 'p', kind: 'prompt', x: 0, y: 0, text: 'hi' }], edges: [], createdAt: 1, updatedAt: 1 };
  localStorage.setItem(lastKey('mac'), 'w1');
  setState({ workflowId: null, conn: 'connected', bots: [{ id: 'b1', name: 'Bo' }], remembered: { [WORKFLOWS_KEY]: { at: 1, value: [w] } } } as never);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
  const tools = host.querySelector<HTMLElement>('[data-wf-tools]')!;
  const zoom = host.querySelector('[data-wf-zoom]')!;
  const left = () => 670 / 2 - 380 / 2 + Number(/\+ (-?\d+)px/.exec(tools.style.translate)?.[1] ?? 0);
  expect(left()).toBeGreaterThanOrEqual(8 + zoomWidth);
  zoomWidth = 246;
  await act(async () => { for (const x of [...watchers]) if (x.seen.has(zoom)) x.tell(); });
  expect(left()).toBeGreaterThanOrEqual(8 + zoomWidth);
});
