// @vitest-environment happy-dom
/** Adding a device is one dialog whose contents change: Back is its own, the keyboard goes along, and sizes answer the arrow keys. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AddDeviceDialog } from './AddDevice';
import { useWorkDevices } from './deviceStore';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

let root: Root;
let host: HTMLDivElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
const named = (name: RegExp) => [...dialog().querySelectorAll<HTMLElement>('button')].find((b) => name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))!;
const press = (el: HTMLElement) => act(async () => el.click());
const key = (k: string) => act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); });
const chosen = () => [...dialog().querySelectorAll('[role="radio"][aria-checked="true"]')].map((r) => r.getAttribute('aria-label') ?? r.textContent);

beforeEach(async () => {
  useWorkDevices.setState({
    supported: true, failed: false,
    list: { devices: [], max: 5, rates: { cpu: 0.2, memoryGb: 0.05, diskGb: 0.01 }, offers: [{ cpu: 2, memory: 4, disk: { min: 12, max: 12 } }, { cpu: 4, memory: 16, disk: { min: 12, max: 40 } }] },
  });
  host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
  await act(async () => root.render(createElement(AddDeviceDialog, { onClose: vi.fn(), onAdded: vi.fn() })));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it('keeps one dialog from one step to the next, and gives the focus to the step', async () => {
  const first = dialog();
  await press(named(/^Cloud computer/));
  expect(dialog()).toBe(first);
  expect(dialog().querySelector('h2')!.textContent).toBe('Cloud computer');
  expect(document.activeElement).toBe(named(/^Back$/));
  await press(named(/^Back$/));
  expect(dialog()).toBe(first);
  expect(document.activeElement).toBe(named(/^Cloud computer/));
});

it('moves the size with the arrow keys, its disks and price with it', async () => {
  await press(named(/^Cloud computer/));
  expect(chosen()).toEqual(['4 GB / 2 vCPU', '12 GB']);
  expect(dialog().textContent).toContain('0.72 credits an hour');
  dialog().querySelector<HTMLElement>('[role="radio"]')!.focus();
  await key('ArrowRight');
  expect(chosen()).toEqual(['16 GB / 4 vCPU', '12 GB']);
  expect(document.activeElement!.getAttribute('aria-label')).toBe('16 GB / 4 vCPU');
  expect(dialog().querySelectorAll('[role="radio"]').length).toBe(5);
  expect(dialog().textContent).toContain('1.72 credits an hour');
});
