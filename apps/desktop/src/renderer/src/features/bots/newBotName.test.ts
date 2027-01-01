// @vitest-environment happy-dom
/** New bot comes with a name in its field, selected, so what is typed replaces it rather than following it. */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NewBotDialog } from './NewBotDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

let root: Root;
let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it('selects the name it suggests each time it opens', async () => {
  for (const open of [true, false, true]) {
    await act(async () => root.render(createElement(NewBotDialog, { open, onClose: () => {} })));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    if (!open) continue;
    const field = document.querySelector<HTMLInputElement>('input[data-autofocus]')!;
    expect(field.value.length).toBeGreaterThan(0);
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
  }
});
