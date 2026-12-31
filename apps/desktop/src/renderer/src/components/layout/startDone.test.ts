// @vitest-environment happy-dom
/** The logo makes way for a first screen that is no chat: the welcome steps and the sign-in without waiting for a chat behind them, and the refused connection, whose words it would cover. */
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

document.body.innerHTML = '<div id="start"><div class="appu"><i class="appu-body"></i></div></div><div id="root"></div>';
const { setState } = await import('../../lib/store');
const { ConnectionOverlay } = await import('./Connection');
const { StartDone } = await import('./StartScreen');

const start = document.getElementById('start')!;
let root: Root;
/** how long the logo stays once `what` is drawn, up to 5 s */
async function leaves(what: ReactElement): Promise<number | null> {
  await act(async () => { root.render(what); });
  for (let ms = 0; ms <= 5000; ms += 100) {
    if (start.hasAttribute('data-in')) return ms;
    await act(async () => { vi.advanceTimersByTime(100); });
  }
  return null;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  setState({ conn: 'connecting', threads: [], convo: {}, groups: [], selectedBotId: 'b', selectedGroupId: null, selectedThreadId: 't' } as never);
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => { root.unmount(); }); vi.useRealTimers(); start.removeAttribute('data-in'); start.hidden = false; vi.resetModules(); });

it('waits for no chat on a screen of its own', async () => {
  expect(await leaves(createElement(StartDone, { alone: true }))).toBeLessThanOrEqual(1600);
});

it('makes way for the refused connection', async () => {
  setState({ conn: 'unauthorized' } as never);
  expect(await leaves(createElement(ConnectionOverlay))).toBeLessThanOrEqual(1600);
  expect(document.querySelector('h1')).toBeTruthy();
});
