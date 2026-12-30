// @vitest-environment happy-dom
/** Settings takes the keyboard as it opens, and closed gives it back to what had it. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const { SettingsModal } = await import('./SettingsView');
const { setState, ui } = await import('../../lib/store');

let root: Root;
let box: HTMLTextAreaElement;
const search = () => document.querySelector<HTMLInputElement>('.settings-sheet input');

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setState({ settingsSection: null, narrow: false });
  box = document.body.appendChild(document.createElement('textarea'));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => { root.render(createElement(SettingsModal)); });
  box.focus();
});
afterEach(async () => {
  await act(async () => { ui.closeSettings(); });
  await act(async () => { root.unmount(); });
  document.body.innerHTML = '';
});

describe('Settings and the keyboard', () => {
  it('gives it back to the message box once closed', async () => {
    await act(async () => { ui.openSettings('general'); });
    expect(document.activeElement).toBe(search());
    await act(async () => { ui.closeSettings(); });
    expect(document.activeElement).toBe(box);
  });

  it('leaves it with what took it meanwhile', async () => {
    await act(async () => { ui.openSettings('general'); });
    const other = document.body.appendChild(document.createElement('input'));
    other.focus();
    await act(async () => { ui.closeSettings(); });
    expect(document.activeElement).toBe(other);
  });
});
