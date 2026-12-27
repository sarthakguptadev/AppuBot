// @vitest-environment happy-dom
/** When the web app's loading logo counts the chat on screen as there (StartScreen.tsx). */
import { describe, expect, it } from 'vitest';
import type { AppState } from '../../lib/store';
import { chatIsRead } from './StartScreen';

const state = (s: Partial<Record<keyof AppState, unknown>>): AppState => ({
  selectedBotId: 'b', selectedThreadId: 't', selectedGroupId: null, groups: [], groupLoaded: {}, mainPage: null, pendingPermissions: [],
  threads: [{ id: 't', botId: 'b', status: 'idle' }], convo: { t: { ids: ['m'], byId: {}, loaded: false } }, ...s,
}) as unknown as AppState;

describe('the chat on screen is there', () => {
  it('with its messages, or when they failed', () => {
    expect(chatIsRead(state({}))).toBe(true);
    expect(chatIsRead(state({ convo: {} }))).toBe(false);
    expect(chatIsRead(state({ convo: { t: { ids: [], byId: {}, loaded: false, failed: true } } }))).toBe(true);
  });

  it('with the question it waits on', () => {
    const threads = [{ id: 't', botId: 'b', status: 'waiting' }];
    expect(chatIsRead(state({ threads }))).toBe(false);
    expect(chatIsRead(state({ threads, pendingPermissions: [{ id: 'p', threadId: 't' }] }))).toBe(true);
  });

  it('whatever another bot waits on', () => {
    expect(chatIsRead(state({ threads: [{ id: 'x', botId: 'c', status: 'waiting' }] }))).toBe(true);
  });
});
