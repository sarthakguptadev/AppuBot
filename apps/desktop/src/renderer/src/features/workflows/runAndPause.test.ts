// @vitest-environment happy-dom
/**
 * The page around a workflow's runs and its own start: Ctrl+Enter starts one run on the live board and none while one
 * goes or the key is held, Stop all stops every open run, a workflow a message starts can be paused like a schedule,
 * a blank workflow keeps its page when it is first saved, and a request typed in the chat survives a tab switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const call = vi.hoisted(() => vi.fn(async (method: string, p: Record<string, unknown>) => (method === 'workflows.create'
  ? { id: 'wfl_new', name: p.name ?? 'New workflow', enabled: true, nodes: p.nodes ?? [], edges: [], createdAt: 9, updatedAt: 9 }
  : method === 'workflows.update'
    ? { id: p.id, name: 'x', enabled: true, nodes: (p.patch as { nodes?: unknown[] }).nodes ?? [], edges: [], createdAt: 9, updatedAt: 10 }
    : undefined)));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', connectionRole: () => 'owner', rpc: vi.fn(async () => undefined) }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn(), loadConversation: vi.fn() }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY, useRuns } = await import('./workflowsClient');
const { WorkflowsView, forgetWorkflowSession } = await import('./WorkflowsView');
const { lastKey } = await import('./lastWorkflow');

const trig = (id: string, trigger: Record<string, unknown> = { type: 'manual' }) => ({ id, kind: 'trigger', x: 0, y: 0, trigger });
const wf = (id: string, name: string, at: number, trigger?: Record<string, unknown>, enabled = true) => ({ id, name, enabled, nodes: [trig(`${id}_t`, trigger)], edges: [], createdAt: at, updatedAt: at });
const run = (id: string, number: number, status: string) => ({ id, workflowId: 'wfl_a', number, status, trigger: 'manual', nodes: [trig('wfl_a_t')], edges: [], stepRuns: [{ nodeId: 'wfl_a_t', status: status === 'queued' ? 'pending' : 'running', attempts: [] }], createdAt: number, startedAt: number });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')];
const rowNamed = (text: string) => rows().find((x) => x.textContent?.includes(text));
const openSwitcher = async () => { await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); }); await settle(); };
const stage = () => document.querySelector<HTMLElement>('.wf-stage')!;
const ctrlEnter = async (repeat = false) => { await act(async () => { stage().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, repeat, bubbles: true, cancelable: true })); }); await settle(); };
const calls = (m: string) => call.mock.calls.filter(([x]) => x === m);
const pick = async (name: string) => {
  await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); });
  await settle();
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].find((x) => x.textContent?.includes(name))!.click(); });
  await settle(20);
};

let root: Root;
let host: HTMLDivElement;
const mount = async (list: unknown[], open = 'wfl_a') => {
  localStorage.setItem(lastKey('mac'), open);
  setState({ toasts: [], workflowId: null, remembered: { [WORKFLOWS_KEY]: { at: 1, value: list } } } as never);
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
  useRuns.setState({ computer: 'mac', byWorkflow: {}, older: {} });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

describe('Run workflow', () => {
  it('Ctrl+Enter starts one run, none while the key is held', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    await ctrlEnter();
    await ctrlEnter(true);
    expect(calls('workflows.run')).toHaveLength(1);
  });

  it('Ctrl+Enter starts nothing while a run goes', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    await act(async () => { useRuns.setState({ byWorkflow: { wfl_a: [run('run_1', 1, 'running')] as never } }); });
    await ctrlEnter();
    expect(calls('workflows.run')).toHaveLength(0);
  });

  it('Stop all stops every open run, the queued ones too', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    await act(async () => { useRuns.setState({ byWorkflow: { wfl_a: [run('run_3', 3, 'queued'), run('run_2', 2, 'queued'), run('run_1', 1, 'running')] as never } }); });
    await act(async () => { [...document.querySelectorAll<HTMLElement>('button')].find((x) => x.textContent?.includes('Open runs'))!.click(); });
    await settle();
    await act(async () => { rowNamed('Stop all')!.click(); });
    await settle();
    expect(calls('workflows.stop').map(([, p]) => (p as { runId: string }).runId).sort()).toEqual(['run_1', 'run_2', 'run_3']);
  });
});

describe('Pause', () => {
  it('is offered for a workflow a message starts, and shows when it is off', async () => {
    await mount([wf('wfl_a', 'Alpha', 1, { type: 'message' }), wf('wfl_b', 'Beta', 2, { type: 'telegram' }, false)]);
    await openSwitcher();
    expect(rowNamed('Pause')).toBeTruthy();
    expect(rowNamed('Beta')?.textContent).toContain('Paused');
  });

  it('is not offered for a workflow started by hand', async () => {
    await mount([wf('wfl_a', 'Alpha', 1)]);
    await openSwitcher();
    expect(rowNamed('Pause')).toBeUndefined();
  });
});

describe('A blank workflow', () => {
  it('keeps its page when it is first saved', async () => {
    await mount([]);
    const box = document.querySelector('.wf-box') as HTMLElement & { mark?: boolean };
    box.mark = true;
    await act(async () => { document.querySelector<HTMLElement>('.wf-corner-name')!.click(); });
    await settle();
    const field = document.querySelector<HTMLInputElement>('.wf-switch-name')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Morning');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle(50);
    expect(calls('workflows.create')).toHaveLength(1);
    expect((document.querySelector('.wf-box') as typeof box).mark).toBe(true);
  });
});

describe('The chat', () => {
  it('keeps a request typed but not sent when another workflow is opened and back', async () => {
    await mount([wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2)]);
    if (document.querySelector('.wf-chat[data-minimized]')) await act(async () => { document.querySelector<HTMLElement>('.wf-chat-chevron')!.click(); });
    await settle();
    const box = document.querySelector<HTMLTextAreaElement>('.wf-chat textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'add a summary step');
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await pick('Beta');
    await pick('Alpha');
    expect(document.querySelector<HTMLTextAreaElement>('.wf-chat textarea')?.value).toBe('add a summary step');
  });
});
