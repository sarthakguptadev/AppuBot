// @vitest-environment happy-dom
/**
 * The bar over the board as real tabs: + opens a blank workflow in a new tab each time (saving nothing, and a blank tab
 * stays open until closed), opening a workflow from All workflows opens or focuses its tab, a tab closes with its × or a
 * middle click (the next one taking over), a double click renames it, the row stays put while the board under it
 * changes, a workflow deleted elsewhere hands over to the nearest tab, and the open tabs (in order) and the workflow on
 * screen are kept between runs, apart for each computer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const call = vi.hoisted(() => vi.fn(async (method: string, p: Record<string, unknown>) => (method === 'workflows.update'
  ? { id: p.id, name: (p.patch as { name?: string }).name ?? 'x', enabled: true, nodes: [], edges: [], createdAt: 1, updatedAt: 3 }
  : method === 'workflows.create'
    ? { id: 'wfl_new', name: p.name ?? 'New workflow', enabled: true, nodes: p.nodes ?? [], edges: [], createdAt: 9, updatedAt: 9 }
    : undefined)));
const computer = vi.hoisted(() => ({ now: 'mac' }));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => computer.now, rpc: vi.fn(async () => undefined) }));
vi.mock('../../lib/actions', async (real) => ({ ...(await real<object>()), call, confirm: vi.fn(), openThread: vi.fn() }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY } = await import('./workflowsClient');
const { WorkflowsView, forgetWorkflowSession } = await import('./WorkflowsView');
const { tabsKey, lastKey } = await import('./tabsModel');

const wf = (id: string, name: string, at: number) => ({ id, name, enabled: true, nodes: [{ id: `${id}_t`, kind: 'trigger', x: 0, y: 0, trigger: { type: 'manual' } }], edges: [], createdAt: at, updatedAt: at });
const settle = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
const names = () => tabs().map((x) => x.textContent);
const picked = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;
const tab = (name: string) => tabs().find((x) => x.textContent === name)!;
const plus = () => document.querySelector<HTMLButtonElement>('.wf-tab-new')!;
const saved = (m: string) => call.mock.calls.filter(([x]) => x === m);

let root: Root;
let host: HTMLDivElement;
const mount = async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(WorkflowsView)); });
  await settle(50);
};
const unmount = async () => { await act(async () => { root.unmount(); }); host.remove(); };
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  call.mockClear();
  localStorage.clear();
  forgetWorkflowSession();
  computer.now = 'mac';
  setState({ remembered: { [WORKFLOWS_KEY]: { at: 1, value: [wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2), wf('wfl_c', 'Gamma', 3)] } } } as never);
  await mount();
});
afterEach(unmount);

describe('Workflow tabs', () => {
  it('opens on one tab, marked single, and keeps it', async () => {
    expect(names()).toEqual(['Alpha']);
    expect(document.querySelector('.wf-tab-row')?.hasAttribute('data-single')).toBe(true);
    expect(localStorage.getItem(tabsKey('mac'))).toBe('wfl_a');
    expect(localStorage.getItem(lastKey('mac'))).toBe('wfl_a');
  });

  it('+ opens a blank workflow in a new tab each time, at the end of the row, and saves nothing', async () => {
    await act(async () => { plus().click(); });
    expect(names()).toEqual(['Alpha', 'New workflow']);
    expect(picked()).toBe('New workflow');
    await act(async () => { plus().click(); });
    expect(names()).toEqual(['Alpha', 'New workflow', 'New workflow']);
    expect(tabs()[2]!.getAttribute('aria-selected')).toBe('true');
    await settle(600);
    expect(saved('workflows.create')).toHaveLength(0);
    expect(localStorage.getItem(tabsKey('mac'))).toBe('wfl_a');
  });

  it('with nothing saved, + still opens another blank tab', async () => {
    await unmount();
    setState({ remembered: { [WORKFLOWS_KEY]: { at: 1, value: [] } } } as never);
    await mount();
    expect(names()).toEqual(['New workflow']);
    await act(async () => { plus().click(); });
    expect(names()).toEqual(['New workflow', 'New workflow']);
    await settle(600);
    expect(saved('workflows.create')).toHaveLength(0);
  });

  it('a blank tab stays open when another tab is picked, and goes once closed', async () => {
    await act(async () => { plus().click(); });
    await act(async () => { tab('Alpha').click(); });
    expect(names()).toEqual(['Alpha', 'New workflow']);
    expect(picked()).toBe('Alpha');
    await act(async () => { tab('New workflow').click(); });
    expect(picked()).toBe('New workflow');
    await act(async () => { tab('New workflow').querySelector<HTMLElement>('[data-tab-close]')!.click(); });
    expect(names()).toEqual(['Alpha']);
    expect(picked()).toBe('Alpha');
  });

  it('renaming a blank tab that is not on screen saves it under the name, in its place', async () => {
    await act(async () => { plus().click(); });
    await act(async () => { tab('Alpha').click(); });
    await act(async () => { tab('New workflow').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    await settle(450);
    const field = document.querySelector<HTMLInputElement>('.wf-tab-rename')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Morning');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle(50);
    expect(saved('workflows.create').at(-1)?.[1]).toMatchObject({ name: 'Morning' });
    expect(names()).toEqual(['Alpha', 'Morning']);
    expect(localStorage.getItem(tabsKey('mac'))).toBe('wfl_a\nwfl_new');
  });

  it('a workflow opened from All workflows opens its tab at the end, or focuses it', async () => {
    const open = async (name: string) => {
      await act(async () => { document.querySelector<HTMLElement>('[aria-label="Switch workflow"]')!.click(); });
      await settle();
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemradio"]')].find((x) => x.textContent?.includes(name))!;
      await act(async () => { item.click(); });
      await settle();
    };
    await open('Gamma');
    expect(names()).toEqual(['Alpha', 'Gamma']);
    expect(picked()).toBe('Gamma');
    await open('Beta');
    expect(names()).toEqual(['Alpha', 'Gamma', 'Beta']);
    await open('Alpha');
    expect(names()).toEqual(['Alpha', 'Gamma', 'Beta']);
    expect(picked()).toBe('Alpha');
    expect(document.querySelector('.wf-tab-row')?.hasAttribute('data-single')).toBe(false);
  });

  it('closes with the × (the one to the right takes over) and with a middle click', async () => {
    localStorage.setItem(tabsKey('mac'), 'wfl_a\nwfl_b\nwfl_c');
    localStorage.setItem(lastKey('mac'), 'wfl_b');
    await unmount();
    await mount();
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(picked()).toBe('Beta');
    await act(async () => { tab('Beta').querySelector<HTMLElement>('[data-tab-close]')!.click(); });
    expect(names()).toEqual(['Alpha', 'Gamma']);
    expect(picked()).toBe('Gamma');
    await act(async () => { tab('Alpha').dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 })); });
    expect(names()).toEqual(['Gamma']);
    expect(localStorage.getItem(tabsKey('mac'))).toBe('wfl_c');
  });

  it('keeps the tabs in order, and the one on screen, across a restart', async () => {
    localStorage.setItem(tabsKey('mac'), 'wfl_c\nwfl_gone\nwfl_a');
    localStorage.setItem(lastKey('mac'), 'wfl_c');
    await unmount();
    await mount();
    expect(names()).toEqual(['Gamma', 'Alpha']);
    expect(picked()).toBe('Gamma');
    expect(localStorage.getItem(tabsKey('mac'))).toBe('wfl_c\nwfl_a');
  });

  it('renames a tab in place on a double click', async () => {
    await act(async () => { tab('Alpha').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); });
    await settle(450);
    const field = document.querySelector<HTMLInputElement>('.wf-tab-rename')!;
    expect(field.value).toBe('Alpha');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Renamed');
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    await settle();
    expect(saved('workflows.update').at(-1)?.[1]).toEqual({ id: 'wfl_a', patch: { name: 'Renamed' } });
  });

  it('back and forward move through the tabs seen', async () => {
    localStorage.setItem(tabsKey('mac'), 'wfl_a\nwfl_b\nwfl_c');
    await unmount();
    await mount();
    const back = () => document.querySelector<HTMLButtonElement>('[aria-label="Back"]')!;
    const forward = () => document.querySelector<HTMLButtonElement>('[aria-label="Forward"]')!;
    await act(async () => { tab('Beta').click(); });
    await act(async () => { tab('Gamma').click(); });
    await act(async () => { back().click(); });
    expect(picked()).toBe('Beta');
    await act(async () => { back().click(); });
    expect(picked()).toBe('Alpha');
    await act(async () => { forward().click(); });
    expect(picked()).toBe('Beta');
    expect(names()).toEqual(['Alpha', 'Beta', 'Gamma']);
  });

  it('keeps the row mounted while the board changes: arrow keys walk the tabs and focus follows', async () => {
    localStorage.setItem(tabsKey('mac'), 'wfl_a\nwfl_b\nwfl_c');
    await unmount();
    await mount();
    const row = document.querySelector('.wf-tab-row');
    tab('Alpha').focus();
    await act(async () => { tab('Alpha').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    await settle(50);
    expect(picked()).toBe('Beta');
    expect(document.querySelector('.wf-tab-row')).toBe(row);
    expect(document.activeElement).toBe(tab('Beta'));
    await act(async () => { tab('Beta').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
    await settle(50);
    expect(picked()).toBe('Gamma');
    expect(document.activeElement).toBe(tab('Gamma'));
  });

  it('closing a tab from the keyboard keeps focus on the tab now picked', async () => {
    localStorage.setItem(tabsKey('mac'), 'wfl_a\nwfl_b\nwfl_c');
    localStorage.setItem(lastKey('mac'), 'wfl_b');
    await unmount();
    await mount();
    tab('Beta').focus();
    await act(async () => { tab('Beta').dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); });
    await settle(50);
    expect(names()).toEqual(['Alpha', 'Gamma']);
    expect(document.activeElement).toBe(tab('Gamma'));
  });

  it('a workflow deleted elsewhere while on screen hands over to the nearest open tab', async () => {
    localStorage.setItem(tabsKey('mac'), 'wfl_a\nwfl_b\nwfl_c');
    localStorage.setItem(lastKey('mac'), 'wfl_b');
    await unmount();
    await mount();
    expect(picked()).toBe('Beta');
    await act(async () => { setState({ remembered: { [WORKFLOWS_KEY]: { at: 2, value: [wf('wfl_a', 'Alpha', 1), wf('wfl_c', 'Gamma', 3)] } } } as never); });
    await settle();
    expect(names()).toEqual(['Alpha', 'Gamma']);
    expect(picked()).toBe('Gamma');
    expect(localStorage.getItem(lastKey('mac'))).toBe('wfl_c');
  });

  it('keeps each computer\'s tabs, blank tabs and way back apart', async () => {
    await act(async () => { plus().click(); });
    expect(names()).toEqual(['Alpha', 'New workflow']);
    localStorage.setItem(tabsKey('cloud'), 'wfl_y');
    localStorage.setItem(lastKey('cloud'), 'wfl_y');
    computer.now = 'cloud';
    await act(async () => { setState({ remembered: { [WORKFLOWS_KEY]: { at: 5, value: [wf('wfl_x', 'Xray', 1), wf('wfl_y', 'Yankee', 2)] } } } as never); });
    await settle();
    expect(names()).toEqual(['Yankee']);
    expect(document.querySelector<HTMLButtonElement>('[aria-label="Back"]')!.disabled).toBe(true);
    expect(localStorage.getItem(tabsKey('mac'))).toBe('wfl_a');
    computer.now = 'mac';
    await act(async () => { setState({ remembered: { [WORKFLOWS_KEY]: { at: 6, value: [wf('wfl_a', 'Alpha', 1), wf('wfl_b', 'Beta', 2), wf('wfl_c', 'Gamma', 3)] } } } as never); });
    await settle();
    expect(names()).toEqual(['Alpha', 'New workflow']);
  });
});
