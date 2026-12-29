// @vitest-environment happy-dom
/** Planning on the web: one row over the calendar holds the range, the steps with Today and the views, with no bar. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: true }));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), activeComputer: () => 'cloud', rpc: vi.fn(async () => []) }));
const { setState } = await import('../../lib/store');
const { PlanningView } = await import('./PlanningView');

let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setState({ routines: [{ id: 'r1', botId: 'b1', name: 'Digest', prompt: 'x', enabled: true, cron: '0 9 * * *' }], bots: [], remembered: { 'loaded:routines': { at: 1, value: true } } } as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(PlanningView)); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

const row = () => document.querySelector<HTMLElement>('.page-bare-row')!;
const button = (label: string) => [...row().querySelectorAll<HTMLButtonElement>('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').startsWith(label))!;
const range = () => row().querySelector('.plan-range')!.textContent;
const click = async (el: HTMLElement) => { await act(async () => { el.click(); }); };

it('steps through the months and back to today, and picks a view, from the one row', async () => {
  expect(document.querySelector('.page-top')).toBeNull();
  expect(document.querySelectorAll('.plan-range')).toHaveLength(1);
  expect(document.body.textContent).not.toContain('Times in');
  const now = range();
  expect(button('Today').disabled).toBe(true);
  await click(button('Next'));
  expect(range()).not.toBe(now);
  await click(button('Previous'));
  await click(button('Previous'));
  await click(button('Today'));
  expect(range()).toBe(now);
  await click(button('Week'));
  expect(button('Week').getAttribute('aria-selected')).toBe('true');
  expect(range()).not.toBe(now);
});
