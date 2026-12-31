// @vitest-environment happy-dom
/**
 * What a page says shows over all of it: the page's own row (Workflows' run controls lie over its board) and its
 * content are together in what comes under the strip, so they move down by its height as one.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MotionGlobalConfig } from 'motion/react';
import { NOWHERE, resetSaid, say } from '../../lib/said';
import { PageFrame } from './PageHeader';

MotionGlobalConfig.skipAnimations = true;
let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetSaid();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => { root.render(createElement(PageFrame, { title: 'Workflows', titleHidden: true, actions: createElement('button', { id: 'run' }), children: createElement('div', { id: 'board' }) })); });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

it('keeps the page\'s controls and its content together under one strip and under two', async () => {
  const body = document.querySelector('.page-bare-body')!;
  for (const title of ['Alpha deleted', 'Beta deleted']) {
    await act(async () => { say({ title, level: 'info', from: NOWHERE }); });
    const strips = [...document.querySelectorAll('[data-said-note]')];
    expect(strips.at(-1)?.textContent).toContain(title);
    for (const s of strips) {
      expect(body.contains(s)).toBe(false);
      expect(s.compareDocumentPosition(body) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(body.contains(document.getElementById('run'))).toBe(true);
    expect(body.contains(document.getElementById('board'))).toBe(true);
    expect(body.classList.contains('relative')).toBe(true);
  }
});
