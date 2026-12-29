// @vitest-environment happy-dom
/**
 * All workflows: each folder opens to the workflows in it (an empty one says so), rows show a step count, Move to folder
 * files the workflow on screen, and Delete workflow empties the board with an Undo notice: Undo brings it back, and
 * once the notice goes the workflow is deleted and the next tab opens.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';

MotionGlobalConfig.skipAnimations = true;
const call = vi.hoisted(() => vi.fn(async (_m: string, _p: Record<string, unknown>) => ({ ok: true })));
const rpc = vi.hoisted(() => vi.fn(async (m: string, p?: Record<string, unknown>) => (m === 'workflows.folder' ? { folders: [{ id: 'fld_a', name: 'Finance' }, ...(p?.type === 'create' ? [{ id: p.id, name: p.name }] : [])], placement: { wfl_a: 'fld_a' } } : undefined)));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', rpc }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));

const { setState } = await import('../../lib/store');
const { closeSaid, resetSaid, useSaid } = await import('../../lib/said');
const { WORKFLOWS_KEY, FOLDERS_KEY } = await import('./workflowsClient');
const { WorkflowsView } = await import('./WorkflowsView');
const { lastKey } = await import('./lastWorkflow');

const trig = (id: string) => ({ id, kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } });
const wf = (id: string, name: string, at: number, steps = 1) => ({ id, name, enabled: true, nodes: Array.from({ length: steps }, (_, i) => trig(`${id}_${i}`)), edges: [], createdAt: at, updatedAt: at });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
const rowNamed = (text: string) => rows().find((x) => x.textContent?.includes(text));
const openSwitcher = async () => { await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); }); await settle(); };
const picked = () => document.querySelector('.wf-corner-name')?.textContent;

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockClear();
  rpc.mockClear();
  localStorage.clear();
  localStorage.setItem(lastKey('mac'), 'wfl_b');
  resetSaid();
  setState({ workflowId: null, remembered: {
    [WORKFLOWS_KEY]: { at: 1, value: [wf('wfl_a', 'Alpha', 1, 3), wf('wfl_b', 'Beta', 2), wf('wfl_c', 'Gamma', 3, 2)] },
    [FOLDERS_KEY]: { at: 1, value: { folders: [{ id: 'fld_a', name: 'Finance' }, { id: 'fld_e', name: 'Spare' }], placement: { wfl_a: 'fld_a' } } },
  } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(50);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('All workflows', () => {
  it('lists the folders with counts, then the workflows in none with step counts', async () => {
    await openSwitcher();
    const names = rows().map((x) => x.textContent);
    expect(names[0]).toContain('Finance');
    expect(names[0]).toContain('1');
    expect(names[1]).toContain('Spare');
    expect(rowNamed('Beta')?.textContent).toContain('1 step');
    expect(rowNamed('Gamma')?.textContent).toContain('2 steps');
    expect(rows().some((x) => x.textContent === 'Alpha3 steps')).toBe(false);
  });

  it('files the workflow on screen in a folder', async () => {
    await openSwitcher();
    await act(async () => { rowNamed('Move to folder')!.click(); });
    await settle();
    const finance = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].filter((x) => x.textContent === 'Finance').at(-1)!;
    await act(async () => { finance.click(); });
    await settle();
    expect(rpc).toHaveBeenCalledWith('workflows.folder', { type: 'place', workflowIds: ['wfl_b'], folderId: 'fld_a' });
  });

  it('Delete workflow empties the board and offers Undo, which brings it back without deleting', async () => {
    await openSwitcher();
    await act(async () => { rowNamed('Delete workflow')!.click(); });
    await settle();
    expect(document.querySelector('.wf-box')?.hasAttribute('data-deleted')).toBe(true);
    const toast = useSaid.getState().list.at(-1)!;
    expect(toast.title).toBe('Beta deleted');
    await act(async () => { toast.actions![0]!.onClick(); });
    await settle();
    expect(document.querySelector('.wf-box')?.hasAttribute('data-deleted')).toBe(false);
    expect(useSaid.getState().list).toHaveLength(0);
    expect(call.mock.calls.some(([m]) => m === 'workflows.delete')).toBe(false);
  });

  it('once the notice goes, deletes it and the next one in the list opens', async () => {
    await openSwitcher();
    await act(async () => { rowNamed('Delete workflow')!.click(); });
    await settle();
    await act(async () => { closeSaid(useSaid.getState().list.at(-1)!); });
    await settle();
    expect(call).toHaveBeenCalledWith('workflows.delete', { id: 'wfl_b' }, expect.objectContaining({ errorTitle: expect.any(String) }));
    expect(picked()).toBe('Gamma');
  });
});
