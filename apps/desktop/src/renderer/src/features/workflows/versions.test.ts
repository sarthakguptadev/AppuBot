// @vitest-environment happy-dom
/**
 * Version history: All workflows lists the saved versions under the live board; opening one shows its board read-only
 * with the version bar in place of the tools, Esc goes back to the live board, and Make current restores it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const trig = (id: string) => ({ id, kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } });
const old = { id: 'wfv_1', workflowId: 'wfl_a', kind: 'auto', at: 1_000, nodes: [trig('t_old'), { id: 'p_old', kind: 'prompt', x: 400, y: 0, text: 'Old text' }], edges: [], groups: [] };
const call = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', rpc }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY } = await import('./workflowsClient');
const { WorkflowsView } = await import('./WorkflowsView');

const live = { id: 'wfl_a', name: 'Alpha', enabled: true, nodes: [trig('t_live')], edges: [], createdAt: 1, updatedAt: 2 };
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
const click = async (el: HTMLElement | undefined) => { await act(async () => { el!.click(); }); await settle(); };
const openVersions = async () => {
  await click(document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!);
  await click(rows().find((x) => x.textContent?.startsWith('Version history')));
};
const bar = () => document.querySelector('[aria-label="Version preview"]');

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockReset();
  rpc.mockReset();
  call.mockImplementation(async (m: string) => (m === 'workflows.version' ? old : m === 'workflows.restore' ? { ...live, nodes: old.nodes, updatedAt: 9 } : undefined));
  rpc.mockImplementation(async (m: string) => (m === 'workflows.versions' ? [{ id: 'wfv_1', workflowId: 'wfl_a', kind: 'auto', at: 1_000 }] : undefined));
  localStorage.clear();
  setState({ toasts: [], remembered: { [WORKFLOWS_KEY]: { at: 1, value: [live] } } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(50);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('Version history', () => {
  it('lists the live board first, then each version with why it was saved', async () => {
    await openVersions();
    const names = rows().map((x) => x.textContent ?? '');
    expect(names.some((x) => x.startsWith('Current board') && x.endsWith('Live'))).toBe(true);
    expect(names.some((x) => x.endsWith('Auto-saved'))).toBe(true);
  });

  it('opens a version read-only with the version bar, and Esc goes back to the live board', async () => {
    await openVersions();
    await click(rows().find((x) => x.textContent?.endsWith('Auto-saved')));
    await settle(20);
    expect(call).toHaveBeenCalledWith('workflows.version', { id: 'wfl_a', versionId: 'wfv_1' }, expect.objectContaining({ errorTitle: expect.any(String) }));
    expect(bar()).toBeTruthy();
    expect(document.querySelector('[aria-label="Add step"]')).toBeNull();
    expect(document.querySelectorAll('[data-node]')).toHaveLength(2);
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); });
    await settle();
    expect(bar()).toBeNull();
    expect(document.querySelectorAll('[data-node]')).toHaveLength(1);
  });

  it('Make current restores the version', async () => {
    await openVersions();
    await click(rows().find((x) => x.textContent?.endsWith('Auto-saved')));
    await settle(20);
    await click([...bar()!.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent === 'Make current'));
    expect(call).toHaveBeenCalledWith('workflows.restore', { id: 'wfl_a', versionId: 'wfv_1' }, expect.objectContaining({ errorTitle: expect.any(String) }));
    expect(bar()).toBeNull();
  });
});
