// A turn that fails while its chat isn't on screen: the computer's notice says so, once.
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { Thread } from '@appubot/protocol';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };

const { applyEvent } = await import('./events');
const { getState, setState } = await import('./store');

const thread = { id: 't1', botId: 'b1', title: 'Chat', status: 'running', source: 'desktop', lastMessagePreview: '', createdAt: 1, updatedAt: 1 } as Thread;

beforeEach(() => {
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => true });
  setState({ threads: [thread], toasts: [], selectedBotId: null, selectedThreadId: null });
});
afterAll(() => vi.unstubAllGlobals());

const failed = () => applyEvent('message.completed', { threadId: 't1', messageId: 'm1', status: 'error', error: 'Connect your plan first.' });
const shown = () => getState().toasts.map((t) => [t.title, t.body, t.level, t.threadId]);

it('shows one toast, under the bot’s name', () => {
  failed();
  applyEvent('notification', { id: 'ntf_1', title: 'Ada', body: 'Connect your plan first.', threadId: 't1', level: 'error', ts: 1 });
  expect(shown()).toEqual([['Ada', 'Connect your plan first.', 'error', 't1']]);
});

it('still shows one where the computer sends no notice of it', () => {
  failed();
  expect(shown()).toEqual([['A run failed', 'Connect your plan first.', 'error', 't1']]);
});
