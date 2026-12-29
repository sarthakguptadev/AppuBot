// @vitest-environment happy-dom
/**
 * What the page says when things go wrong or go away: a list that can't be read shows Try again in place of a blank
 * board, a delete the computer refuses puts the workflow back, a deleted folder comes back from its notice, and steps
 * deleted on the board come back from the notice too (a locked one says why it stays).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';

const refuse = vi.hoisted(() => ({ delete: false, list: false }));
MotionGlobalConfig.skipAnimations = true;
const call = vi.hoisted(() => vi.fn(async (method: string, _p: Record<string, unknown>) => (method === 'workflows.delete' && refuse.delete ? undefined : { ok: true })));
const rpc = vi.hoisted(() => vi.fn(async (m: string, p?: Record<string, unknown>) => {
  if (m === 'workflows.list') { if (refuse.list) throw new Error('down'); return []; }
  if (m === 'workflows.folder') return { folders: p?.type === 'create' ? [{ id: p.id, name: p.name }] : [], placement: {} };
  return undefined;
}));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', rpc }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));

const { setState } = await import('../../lib/store');
const { closeSaid, resetSaid, useSaid } = await import('../../lib/said');
const { undoHere } = await import('../../lib/done');
const { WORKFLOWS_KEY, FOLDERS_KEY } = await import('./workflowsClient');
const { WorkflowsView, forgetWorkflowSession } = await import('./WorkflowsView');
const { lastKey } = await import('./lastWorkflow');

const step = (id: string, more: Record<string, unknown> = {}) => ({ id, kind: 'prompt', x: 0, y: 0, text: 'hi', ...more });
const wf = (id: string, name: string, at: number, nodes: unknown[] = [step(`${id}_p`)]) => ({ id, name, enabled: true, nodes, edges: [], createdAt: at, updatedAt: at });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
const rowNamed = (text: string) => rows().find((x) => x.textContent?.includes(text));
const openSwitcher = async () => { await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); }); await settle(); };
const stage = () => document.querySelector<HTMLElement>('.wf-stage')!;
const key = async (k: string, el: Element = stage()) => { await act(async () => { el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); }); await settle(); };
const lastToast = () => useSaid.getState().list.at(-1);

let root: Root;
let host: HTMLDivElement;
const mount = async (list: unknown[] | null, folders?: unknown, conn = 'idle') => {
  const ids = (list ?? []).map((x) => (x as { id: string }).id);
  if (ids.length) { localStorage.setItem(lastKey('mac'), ids[0]!); }
  resetSaid();
  setState({ workflowId: null, conn, remembered: { ...(list ? { [WORKFLOWS_KEY]: { at: 1, value: list } } : {}), ...(folders ? { [FOLDERS_KEY]: { at: 1, value: folders } } : {}) } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(50);
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockClear();
  rpc.mockClear();
  refuse.delete = false;
  refuse.list = false;
  localStorage.clear();
  forgetWorkflowSession();
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('A list that can\'t be read', () => {
  it('says so with Try again in place of a blank board', async () => {
    refuse.list = true;
    await mount(null, undefined, 'connected');
    await settle(50);
    expect(document.querySelector('.wf-stage')).toBeNull();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('Try again');
  });
});

describe('Delete workflow', () => {
  it('puts the workflow back on the board when the computer can\'t delete it', async () => {
    refuse.delete = true;
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    await openSwitcher();
    await act(async () => { rowNamed('Delete workflow')!.click(); });
    await settle();
    expect(document.querySelector('.wf-box')?.hasAttribute('data-deleted')).toBe(true);
    await act(async () => { closeSaid(useSaid.getState().list.find((x) => x.title === 'Alpha deleted')!); });
    await settle(20);
    expect(call).toHaveBeenCalledWith('workflows.delete', { id: 'wfl_a' }, expect.anything());
    expect(document.querySelector('.wf-box')?.hasAttribute('data-deleted')).toBe(false);
    expect(document.querySelector('.wf-corner-name')?.textContent).toBe('Alpha');
  });
});

describe('Delete folder', () => {
  it('says nothing, and its undo brings the folder back with its workflows', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)], { folders: [{ id: 'fld_a', name: 'Finance' }], placement: { wfl_a: 'fld_a' } });
    await openSwitcher();
    await act(async () => { rowNamed('Finance')!.click(); });
    await settle();
    await act(async () => { rows().filter((x) => x.textContent?.includes('Delete folder')).at(-1)!.click(); });
    await settle(20);
    expect(rpc).toHaveBeenCalledWith('workflows.folder', { type: 'delete', folderId: 'fld_a' });
    expect(lastToast()).toBeUndefined();
    await act(async () => { undoHere(); });
    await settle(20);
    expect(rpc).toHaveBeenCalledWith('workflows.folder', { type: 'create', id: 'fld_a', name: 'Finance', workflowIds: ['wfl_a'] });
  });
});

describe('Deleting steps', () => {
  it('says nothing, and Ctrl+Z brings them back', async () => {
    await mount([wf('wfl_a', 'Alpha', 1, [step('n_a'), step('n_b', { x: 400 })])]);
    await act(async () => { stage().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })); });
    await key('Delete');
    expect(document.querySelectorAll('.wf-node')).toHaveLength(0);
    expect(lastToast()).toBeUndefined();
    await act(async () => { stage().dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })); });
    await settle();
    expect(document.querySelectorAll('.wf-node')).toHaveLength(2);
  });

  it('says why a locked step stays', async () => {
    await mount([wf('wfl_a', 'Alpha', 1, [step('n_a', { locked: true })])]);
    await act(async () => { stage().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })); });
    await key('Delete');
    expect(document.querySelectorAll('.wf-node')).toHaveLength(1);
    expect(lastToast()?.title).toBe('Unlock it to delete it');
  });

  it('puts a new notice in place of the last one, with its own time on screen', async () => {
    await mount([wf('wfl_a', 'Alpha', 1, [step('n_b', { locked: true })])]);
    const all = async () => { await act(async () => { stage().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, bubbles: true, cancelable: true })); }); };
    await all();
    await key('Delete');
    const first = lastToast()!;
    await all();
    await key('Delete');
    const notices = useSaid.getState().list;
    expect(notices).toHaveLength(1);
    expect(notices[0]!.title).toBe('Unlock it to delete it');
    expect(notices[0]!.id).not.toBe(first.id);
  });
});
