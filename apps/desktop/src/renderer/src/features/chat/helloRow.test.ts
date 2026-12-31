// @vitest-environment happy-dom
/**
 * A new bot's hello lands finished while the chat shows it at work: the working row stays where it is, under the hello,
 * and is the first question's as that begins. Never two of them, and none once nothing more comes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Message, Thread } from '@appubot/protocol';

const { setState } = await import('../../lib/store');
const { Transcript } = await import('./Transcript');

const thread = { id: 't1', botId: 'b1', title: 'Chat', providerId: 'appubot-ai', cwd: '/x', status: 'idle', modes: [], models: [], efforts: [], fastAvailable: false, fast: false, commands: [], source: 'desktop', lastMessagePreview: '', createdAt: 1, updatedAt: 1 } as unknown as Thread;
const hello = { id: 'm1', threadId: 't1', role: 'agent', parts: [{ type: 'text', text: 'Hi, I’m Echo.', said: true }], status: 'complete', via: 'system', createdAt: 5, updatedAt: 5 } as Message;
const next = { ...hello, id: 'm2', parts: [], status: 'streaming', createdAt: 6, updatedAt: 6 } as Message;
const yours = { ...hello, id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi' }], createdAt: 6, updatedAt: 6 } as Message;

let root: Root;
let host: HTMLDivElement;
const has = (messages: Message[], opening: boolean) => act(() => {
  setState({ conn: 'connected', hydrated: true, threads: [{ ...thread, status: opening ? 'idle' : 'running' }], convo: { t1: { ids: messages.map((m) => m.id), byId: Object.fromEntries(messages.map((m) => [m.id, m])), loaded: true, loading: false, hasMore: false } } } as never);
  root.render(createElement(Transcript, { threadId: 't1', botName: 'Echo', opening }));
});
const working = () => [...host.querySelectorAll('[data-slot="ai-status"]')];
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

describe('the working row under a hello', () => {
  it('is one and the same from the empty chat to the first question', () => {
    has([], true);
    const [row] = working();
    expect(working()).toHaveLength(1);
    has([hello], false);
    expect(host.textContent).toContain('Hi, I’m Echo.');
    expect(working()).toEqual([row]);
    has([hello, next], false);
    expect(working()).toEqual([row]);
    wait(2000);
    expect(working()).toEqual([row]);
  });

  it('goes when nothing follows the hello', () => {
    has([], true);
    has([hello], false);
    wait(1000);
    expect(working()).toHaveLength(0);
    expect(host.textContent).toContain('Hi, I’m Echo.');
  });

  it('is not the row of what the person wrote', () => {
    has([], true);
    has([hello], false);
    has([hello, yours], false);
    expect(working()).toHaveLength(0);
  });

  it('is the first message’s own where that is still being written', () => {
    has([], true);
    const [row] = working();
    has([{ ...next, id: 'm1' }], false);
    expect(working()).toEqual([row]);
  });
});
