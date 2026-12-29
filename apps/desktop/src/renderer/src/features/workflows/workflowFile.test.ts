// @vitest-environment happy-dom
/**
 * Export and Import in All workflows: Export saves the board as a file with each bot written by name, and refuses one
 * with something that looks like a secret; Import reads a picked file, shows the dialog with each bot matched by name,
 * and creates the copy paused with the bot here, then opens it. A file that isn't a workflow says so.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';

MotionGlobalConfig.skipAnimations = true;
const call = vi.hoisted(() => vi.fn(async (m: string, p: Record<string, unknown>) => (m === 'workflows.create' ? { id: 'wfl_new', groups: [], edges: [], ...p, createdAt: 9, updatedAt: 9 } : { ok: true })));
const save = vi.hoisted(() => vi.fn());
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'mac', rpc: vi.fn(async () => undefined) }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));
vi.mock('../cloud/remoteFiles', async (real) => ({ ...(await real<object>()), browserSave: save }));

const { setState } = await import('../../lib/store');
const { useSaid } = await import('../../lib/said');
const { WORKFLOWS_KEY } = await import('./workflowsClient');
const { WorkflowsView } = await import('./WorkflowsView');
const { lastKey } = await import('./lastWorkflow');

const agent = (task: string) => ({ id: 'a1', kind: 'agent', x: 400, y: 0, botId: 'bot_ada', task });
const wf = (id: string, name: string, task: string) => ({ id, name, enabled: true, nodes: [{ id: 't1', kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } }, agent(task)], edges: [{ id: 'e1', from: 't1', to: 'a1' }], groups: [], createdAt: 1, updatedAt: 1 });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const rowNamed = (text: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === text);
const choose = async (text: string) => {
  await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); });
  await settle();
  await act(async () => { rowNamed(text)!.click(); });
  await settle(20);
};
const toasts = () => useSaid.getState().list.map((x) => x.title);
let picked: string | null = null;
const realClick = HTMLInputElement.prototype.click;

const onScreen = () => document.querySelector('.wf-corner-name')?.textContent;
const pick = async (name: string) => {
  await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); });
  await settle();
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].find((x) => x.textContent?.includes(name))!.click(); });
  await settle(20);
};

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockClear();
  save.mockClear();
  picked = null;
  HTMLInputElement.prototype.click = function (this: HTMLInputElement) {
    if (this.type !== 'file') { realClick.call(this); return; }
    if (picked === null) return;
    Object.defineProperty(this, 'files', { value: [new File([picked], 'morning.appubot-workflow.json', { type: 'application/json' })] });
    this.onchange?.(new Event('change'));
  };
  localStorage.clear();
  localStorage.setItem(lastKey('mac'), 'wfl_a');
  setState({ workflowId: null, bots: [{ id: 'bot_ada', name: 'Ada' }], remembered: {
    [WORKFLOWS_KEY]: { at: 1, value: [wf('wfl_a', 'Morning', 'Sum up the news'), wf('wfl_s', 'Leaky', 'password: hunter22hunter')] },
  } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(50);
});
afterEach(async () => {
  HTMLInputElement.prototype.click = realClick;
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('Export', () => {
  it('saves the board as a file with each bot written by name', async () => {
    await choose('Export');
    expect(save).toHaveBeenCalledTimes(1);
    const [bytes, name] = save.mock.calls[0]! as [Uint8Array, string];
    expect(name).toBe('Morning.appubot-workflow.json');
    const text = new TextDecoder().decode(bytes);
    expect(text).not.toContain('bot_ada');
    expect(JSON.parse(text).bots).toEqual({ 'bot-1': { kind: 'bot', name: 'Ada' } });
  });

  it('refuses a board with something that looks like a secret, naming the step and field', async () => {
    await pick('Leaky');
    await choose('Export');
    expect(save).not.toHaveBeenCalled();
    expect(toasts().at(-1)).toBe('Remove what looks like a secret first: agent (task)');
  });
});

describe('Import', () => {
  it('shows the file with each bot matched by name, and creates the copy paused with that bot', async () => {
    picked = JSON.stringify({ format: 'appubot.workflow', version: 1, minAppVersion: '0.0.1', name: 'Brief', nodes: [{ ...agent('Sum up'), botId: 'bot-1' }], edges: [], groups: [], bots: { 'bot-1': { kind: 'bot', name: 'ada' } }, assets: {} });
    await choose('Import');
    await settle(20);
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Import Brief');
    expect(dialog.textContent).toContain('The copy starts paused.');
    expect(dialog.querySelector('[data-slot="select"][aria-label="ada"]')?.textContent).toBe('Ada');
    await act(async () => { [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Import')!.click(); });
    await settle(20);
    const made = call.mock.calls.find(([m]) => m === 'workflows.create')![1] as { name: string; enabled: boolean; nodes: { botId?: string }[] };
    expect(made.name).toBe('Brief');
    expect(made.enabled).toBe(false);
    expect(made.nodes[0]!.botId).toBe('bot_ada');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(onScreen()).toContain('Brief');
  });

  it('says in one line when the file isn\'t a workflow', async () => {
    picked = '{"hello":1}';
    await choose('Import');
    await settle(20);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(toasts().at(-1)).toBe('That’s not a workflow file.');
  });
});
