// @vitest-environment happy-dom
/**
 * Workflows on the web, where no bar of its own stands over the board (the window's row of tabs holds the workflow on
 * screen, openTabs.test.ts): the workflow's name stands beside All workflows and renames it, the list switches between workflows and says which one is running, and a new workflow
 * left as it was made leaves nothing behind.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const call = vi.hoisted(() => vi.fn(async (_method: string, _p: Record<string, unknown>): Promise<unknown> => undefined));
vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: true }));
vi.mock('../../lib/tabRow', () => ({ TAB_ROW: true }));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'cloud', connectionRole: () => 'owner', rpc: vi.fn(async () => undefined) }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn(), loadConversation: vi.fn() }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY, useRuns } = await import('./workflowsClient');
const { WorkflowsView, forgetWorkflowSession } = await import('./WorkflowsView');

const wf = (id: string, name: string, at: number, more: Record<string, unknown> = {}) => ({ id, name, enabled: true, nodes: [{ id: `${id}_t`, kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } }], edges: [], createdAt: at, updatedAt: at, ...more });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); await settle(20); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
const list = async () => { await click(document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!); return rows(); };
const pick = async (text: string) => { await click((await list()).find((x) => x.textContent?.includes(text))!); };
const name = () => document.querySelector<HTMLButtonElement>('.wf-corner-name')!;

let root: Root;
let host: HTMLDivElement;
const mount = async (workflows: unknown[]) => {
  setState({ toasts: [], workflowId: null, remembered: { [WORKFLOWS_KEY]: { at: 1, value: workflows } } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(50);
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockClear();
  localStorage.clear();
  forgetWorkflowSession();
  useRuns.setState({ computer: 'cloud', byWorkflow: {}, older: {} });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('Workflows on the web', () => {
  it('has no bar, arrows or tabs, and keeps Run and the workflow\'s name on the board', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    expect(document.querySelector('.page-top')).toBeNull();
    expect(document.querySelector('.wf-tabs')).toBeNull();
    expect(document.querySelector('[aria-label="Back"]')).toBeNull();
    expect(document.querySelector('.wf-controls .wf-cta')?.textContent).toBe('Run workflow');
    expect(name().textContent).toBe('Alpha');
  });

  it('switches between workflows from All workflows, which says which one is running', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2, { lastRun: { id: 'r1', number: 1, status: 'running', at: 3 } })]);
    const beta = (await list()).find((x) => x.textContent?.includes('Beta'))!;
    expect(beta.textContent).toContain('Running');
    await click(beta);
    expect(name().textContent).toBe('Beta');
  });

  it('a click on the name renames the workflow', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    await click(name());
    const field = document.querySelector<HTMLInputElement>('.wf-switch-name')!;
    expect(field.value).toBe('Alpha');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Morning');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await settle(20);
    expect(call.mock.calls.find(([m]) => m === 'workflows.update')?.[1]).toMatchObject({ id: 'wfl_a', patch: { name: 'Morning' } });
  });

  it('a new workflow left untouched is gone, and nothing was saved', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    await pick('New workflow');
    expect(name().textContent).toBe('New workflow');
    expect(document.querySelector('.wf-start')).toBeTruthy();
    await pick('Beta');
    expect(name().textContent).toBe('Beta');
    expect((await list()).filter((x) => x.textContent?.includes('New workflow'))).toHaveLength(1);
    expect(call.mock.calls.some(([m]) => m === 'workflows.create')).toBe(false);
  });
});
