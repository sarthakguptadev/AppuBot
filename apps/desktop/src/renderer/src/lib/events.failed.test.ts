// A turn that fails while its chat isn't on screen: its row is marked, and nothing is said over the chat that is.
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { Thread } from '@appubot/protocol';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };

const { applyEvent } = await import('./events');
const { getState, setState } = await import('./store');
const { resetSaid, useSaid } = await import('./said');

const thread = { id: 't1', botId: 'b1', title: 'Chat', status: 'running', source: 'desktop', lastMessagePreview: '', createdAt: 1, updatedAt: 1 } as Thread;

beforeEach(() => {
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true, querySelector: () => null });
  resetSaid();
  setState({ threads: [thread], unread: {}, selectedBotId: null, selectedThreadId: null });
});
afterAll(() => vi.unstubAllGlobals());

const failed = () => applyEvent('message.completed', { threadId: 't1', messageId: 'm1', status: 'error', error: 'Connect your plan first.' });

it('marks the chat unread and says nothing elsewhere, with the computer’s notice of it or without', () => {
  failed();
  expect(getState().unread.t1).toBe('m1');
  applyEvent('notification', { id: 'ntf_1', title: 'Ada', body: 'Connect your plan first.', threadId: 't1', level: 'error', ts: 1 });
  expect(useSaid.getState().list).toEqual([]);
});
