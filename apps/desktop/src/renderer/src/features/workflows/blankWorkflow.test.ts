// @vitest-environment happy-dom
/**
 * With no workflows the page opens a blank one straight on the board (never an empty screen), and saves it only once
 * something is done with it: opening the page creates nothing; running it creates it, then runs what was created.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const call = vi.hoisted(() => vi.fn(async (method: string, p: Record<string, unknown>) => (method === 'workflows.create'
  ? { id: 'wfl_made', name: p.name ?? 'New workflow', enabled: true, nodes: p.nodes, edges: p.edges, createdAt: 2, updatedAt: 2 }
  : undefined)));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', rpc: vi.fn(async (m: string) => (m === 'workflows.list' ? [] : undefined)) }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY } = await import('./workflowsClient');
const { WorkflowsView } = await import('./WorkflowsView');

const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const created = () => call.mock.calls.filter(([m]) => m === 'workflows.create');

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockClear();
  setState({ remembered: { [WORKFLOWS_KEY]: { at: 1, value: [] } } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('Workflows with none yet', () => {
  it('opens a blank workflow on the board, with its bars, and saves nothing', async () => {
    await settle(600);
    expect(document.body.textContent).not.toContain('No workflows yet');
    expect(document.querySelector('[aria-label="Workflow board"]')).toBeTruthy();
    expect(document.querySelector('[data-node]')).toBeTruthy();
    expect(document.querySelector('.wf-tab')?.textContent).toBe('New workflow');
    expect(document.querySelector('[aria-label="Switch workflow"]')).toBeTruthy();
    expect(document.querySelector('[aria-label="Zoom"]')).toBeTruthy();
    expect(created()).toHaveLength(0);
  });
  it('creates it once it is run, then runs the one created', async () => {
    const run = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Run workflow')!;
    await act(async () => { run.click(); });
    await settle();
    expect(created()).toHaveLength(1);
    expect((created()[0]![1] as { nodes: { kind: string }[] }).nodes.map((n) => n.kind)).toEqual(['trigger']);
    expect(call).toHaveBeenCalledWith('workflows.run', { id: 'wfl_made' });
  });
});
