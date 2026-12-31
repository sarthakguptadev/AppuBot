// @vitest-environment happy-dom
/**
 * A deleted workflow is gone from the window at once (deletedWorkflows.ts): what the page, the list and the tabs show,
 * what still comes from the computer meanwhile, each way its notice can go, Undo, and a delete the connection cut off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';

MotionGlobalConfig.skipAnimations = true;
const cut = vi.hoisted(() => ({ on: false }));
const call = vi.hoisted(() => vi.fn(async (_m: string, _p: Record<string, unknown>): Promise<unknown> => undefined));
const rpc = vi.hoisted(() => vi.fn(async (_m: string, _p?: Record<string, unknown>): Promise<unknown> => undefined));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', rpc }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));

const { GatewayError } = await import('../../lib/gateway');
const { getState, setState } = await import('../../lib/store');
const { closeSaid, resetSaid, unsay, useSaid } = await import('../../lib/said');
const { WORKFLOWS_KEY, loadWorkflows, workflowDeleted, workflowUpdated, workflowsNow } = await import('./workflowsClient');
const { WorkflowsView, forgetWorkflowSession } = await import('./WorkflowsView');
const { forgetDeletedWorkflows } = await import('./deletedWorkflows');
const { tabsNow, useChatTabs, watchChatTabs, openNewTab } = await import('../../components/layout/chatTabState');
const { workflowNamed } = await import('./openWorkflows');
const { lastKey } = await import('./lastWorkflow');

const trig = (id: string, type = 'manual') => ({ id, kind: 'trigger', x: 0, y: 0, trigger: type === 'manual' ? { type } : { type, cron: '0 8 * * *' } });
const wf = (id: string, name: string, at: number, more: Record<string, unknown> = {}) => ({ id, name, enabled: true, nodes: [trig(`${id}_t`)], edges: [], createdAt: at, updatedAt: at, ...more });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
/** Delete workflow in the menu; what is on screen as the press ends is what the next frame shows */
const remove = async () => {
  await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); });
  await settle();
  await act(async () => { rows().find((x) => x.textContent?.includes('Delete workflow'))!.click(); });
};
const shown = () => document.querySelector('.wf-corner-name')?.textContent;
const count = () => document.querySelector('.wf-switch')?.textContent?.replace(/\D+/g, '');
const starts = () => document.querySelector('.wf-start-title')?.textContent;
const notices = () => useSaid.getState().list.map((x) => x.title);
const notice = (title: string) => useSaid.getState().list.find((x) => x.title === title)!;
const undo = async (title: string) => { await act(async () => { notice(title).actions![0]!.onClick(); }); await settle(); };
const deletes = () => rpc.mock.calls.filter(([m]) => m === 'workflows.delete').map(([, p]) => (p as { id: string }).id);
const tabNames = () => tabsNow().ids.map((id) => { const w = useChatTabs.getState().tabs?.[id]?.at.workflowId; return (w && workflowNamed(getState(), w)) ?? '-'; });

let root: Root;
let host: HTMLDivElement;
let stop: () => void;
const mount = async (list: unknown[], conn = 'connected') => {
  rpc.mockImplementation(async (m) => {
    if (m === 'workflows.list') return list;
    if (m === 'workflows.delete' && cut.on) throw new GatewayError('disconnected', 'gone');
    return undefined;
  });
  localStorage.setItem(lastKey('mac'), (list[0] as { id: string }).id);
  setState({ hydrated: true, mainPage: 'workflows', workflowId: null, conn, remembered: { [WORKFLOWS_KEY]: { at: 1, value: list } } } as never);
  stop = watchChatTabs();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(30);
};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  cut.on = false;
  call.mockReset();
  call.mockImplementation(async () => undefined);
  rpc.mockReset();
  forgetDeletedWorkflows();
  resetSaid();
  localStorage.clear();
  forgetWorkflowSession();
  useChatTabs.setState({ computer: '', ids: [], on: null, tabs: {} } as never);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); stop(); });

describe('A deleted workflow', () => {
  it('leaves the starting points on screen at once when it was the only one, and Undo opens it again', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    expect(tabNames()).toEqual(['Alpha']);
    await remove();
    expect([starts(), count(), tabNames()]).toEqual(['Choose a starting point', '0', ['-']]);
    expect(deletes()).toEqual([]);
    await undo('Alpha deleted');
    expect([starts(), count(), shown(), tabNames()]).toEqual([undefined, '1', 'Alpha', ['Alpha']]);
    expect(notices()).toEqual([]);
    expect(deletes()).toEqual([]);
  });

  it('gives way to the workflow in the tab beside it, and Undo brings its own tab back in its place', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2), wf('wfl_c', 'Gamma', 3)]);
    await act(async () => { openNewTab(); });
    await act(async () => { setState({ mainPage: 'workflows', workflowId: 'wfl_c' }); });
    await settle();
    await act(async () => { setState({ workflowId: 'wfl_a' }); });
    await settle();
    expect(tabNames()).toEqual(['Alpha', 'Gamma']);
    await remove();
    expect([shown(), count(), tabNames()]).toEqual(['Gamma', '2', ['Gamma']]);
    await undo('Alpha deleted');
    expect([shown(), count(), tabNames()]).toEqual(['Alpha', '3', ['Alpha', 'Gamma']]);
    await remove();
    await act(async () => { closeSaid(notice('Alpha deleted')); });
    await settle();
    expect(deletes()).toEqual(['wfl_a']);
    expect(useChatTabs.getState().ids).toHaveLength(1);
  });

  it('stays gone whatever the computer still says about it, and comes back as it says it is now', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    await remove();
    await act(async () => { workflowUpdated(wf('wfl_a', 'Alpha 2', 1, { updatedAt: 9 }) as never); });
    expect((await loadWorkflows())!.map((x) => (x as { id: string }).id)).toEqual(['wfl_b']);
    expect([shown(), count()]).toEqual(['Beta', '1']);
    await undo('Alpha deleted');
    expect(shown()).toBe('Alpha 2');
  });

  it('has its own Undo when several go in a row, two of one name too', async () => {
    await mount([wf('wfl_a', 'Same', 1), wf('wfl_b', 'Same', 2), wf('wfl_c', 'Gamma', 3)]);
    await remove();
    await remove();
    expect([shown(), notices()]).toEqual(['Gamma', ['Same deleted', 'Same deleted']]);
    expect(deletes()).toEqual([]);
    await act(async () => { closeSaid(useSaid.getState().list[0]!); });
    expect(deletes()).toEqual(['wfl_a']);
    await undo('Same deleted');
    expect(workflowsNow().map((w) => w.id)).toEqual(expect.arrayContaining(['wfl_b', 'wfl_c']));
    expect(getState().workflowId).toBe('wfl_b');
    expect(deletes()).toEqual(['wfl_a']);
  });

  it('is deleted for good once its notice is off screen with its page, each of them', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    await remove();
    await remove();
    expect(deletes()).toEqual([]);
    await act(async () => { root.unmount(); });
    await settle();
    expect(deletes()).toEqual(['wfl_a', 'wfl_b']);
    root = createRoot(host);
  });

  it('is deleted for good as the window closes, and kept to be sent again by the next one', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    rpc.mockImplementation(() => new Promise(() => {}));
    await remove();
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    expect(deletes()).toEqual(['wfl_a']);
    expect(JSON.parse(localStorage.getItem('appubot:workflows-deleted')!)).toEqual([{ id: 'wfl_a', computer: 'local' }]);
  });

  it('has no Undo left once it was deleted somewhere else', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    await remove();
    await act(async () => { workflowDeleted('wfl_a'); });
    expect(notices()).toEqual([]);
    expect(deletes()).toEqual([]);
  });

  it('stays gone while the connection is down, and is deleted when it is back', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    await remove();
    cut.on = true;
    setState({ conn: 'reconnecting' });
    await act(async () => { closeSaid(notice('Alpha deleted')); });
    await settle(20);
    expect([count(), notices()]).toEqual(['0', []]);
    cut.on = false;
    await settle(1100);
    expect(deletes()).toHaveLength(1);
    await act(async () => { setState({ conn: 'connected' }); });
    await settle(20);
    expect(deletes()).toEqual(['wfl_a', 'wfl_a']);
    expect(count()).toBe('0');
  });

  it('does not start by itself meanwhile, and Undo has it on all along', async () => {
    const on = wf('wfl_a', 'Alpha', 1, { nodes: [trig('t', 'schedule')] });
    await mount([on]);
    call.mockImplementation(async (_m, p) => ({ ...on, ...(p.patch as object), updatedAt: 5 }));
    await remove();
    expect(call).toHaveBeenCalledWith('workflows.update', { id: 'wfl_a', patch: { enabled: false } }, expect.anything());
    await settle();
    await undo('Alpha deleted');
    expect(workflowsNow()[0]!.enabled).toBe(true);
    await settle(10);
    expect(call).toHaveBeenLastCalledWith('workflows.update', { id: 'wfl_a', patch: { enabled: true } }, expect.anything());
  });

  it('does not take the person away from where they went when the computer refuses', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2), wf('wfl_c', 'Gamma', 3)]);
    await remove();
    await act(async () => { setState({ workflowId: 'wfl_c' }); });
    rpc.mockImplementation(async () => { throw new Error('It is running'); });
    await act(async () => { closeSaid(notice('Alpha deleted')); });
    await settle(10);
    expect([shown(), count()]).toEqual(['Gamma', '3']);
    expect(useSaid.getState().list.at(-1)?.body).toBe('It is running');
    unsay(() => true);
  });
});
