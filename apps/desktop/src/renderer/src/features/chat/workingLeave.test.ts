// @vitest-environment happy-dom
/**
 * The working row once the reply is in: it stays under the reply for a moment, then folds away; a turn that starts
 * again takes it back at once, and a reply that was never live has no row to leave.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const { useWorkingLeave, WORKING_LINGER_MS } = await import('./AgentTurn');

function Probe({ streaming }: { streaming: boolean }) {
  return createElement('span', null, String(useWorkingLeave(streaming)));
}

let root: Root;
let host: HTMLDivElement;
const show = (streaming: boolean) => act(() => { root.render(createElement(Probe, { streaming })); });
const leaving = () => host.textContent === 'true';
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('the working row leaving', () => {
  it('stays a moment after the turn ends, then goes', () => {
    show(true);
    expect(leaving()).toBe(false);
    show(false);
    expect(leaving()).toBe(true);
    wait(WORKING_LINGER_MS);
    expect(leaving()).toBe(true);
    wait(300);
    expect(leaving()).toBe(false);
  });

  it('has nothing to leave for a reply that was already done', () => {
    show(false);
    expect(leaving()).toBe(false);
  });

  it('is gone at once when the bot starts working again', () => {
    show(true);
    show(false);
    show(true);
    expect(leaving()).toBe(false);
  });

  it('folds after the linger, in 240ms, and simply goes with reduced motion', () => {
    const css = readFileSync(join(__dirname, '../../index.css'), 'utf8');
    expect(css).toMatch(new RegExp(`\\.chat-working-leave \\{[^}]*animation: chat-working-leave 240ms var\\(--ease-out-quint\\) ${WORKING_LINGER_MS}ms both;`));
    expect(css).toContain('@media (prefers-reduced-motion: reduce) { .chat-working-leave { display: none; } }');
  });
});
