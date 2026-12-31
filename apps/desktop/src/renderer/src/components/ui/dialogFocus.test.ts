// @vitest-environment happy-dom
/**
 * A dialog whose owner writes `onClose` in place and draws again at every key: the field keeps the focus while someone
 * types, Esc calls the newest `onClose`, and closed, the focus goes back to what opened it.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Dialog } from './Dialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

let root: Root;
let host: HTMLDivElement;
const closed = vi.fn();
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

function Owner() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  return createElement('div', null,
    createElement('button', { id: 'opener', onClick: () => setOpen(true) }, 'Log in'),
    createElement(Dialog, { open, title: 'Sign in', onClose: () => { closed(text); setOpen(false); }, children: createElement('input', { id: 'code', value: text, onChange: (e: { target: { value: string } }) => setText(e.target.value) }) }));
}
const type = async (value: string) => {
  const input = document.querySelector<HTMLInputElement>('#code')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await frame();
};

beforeEach(() => { closed.mockClear(); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it('keeps the focus in the field being typed in, and gives it back when closed', async () => {
  await act(async () => root.render(createElement(Owner)));
  const opener = document.querySelector<HTMLButtonElement>('#opener')!;
  opener.focus();
  await act(async () => opener.click());
  await frame();
  document.querySelector<HTMLInputElement>('#code')!.focus();
  for (const v of ['a', 'ab', 'ab#c']) {
    await type(v);
    expect(document.activeElement?.id).toBe('code');
  }
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); });
  expect(closed.mock.calls).toEqual([['ab#c']]);
  expect(document.activeElement?.id).toBe('opener');
});
