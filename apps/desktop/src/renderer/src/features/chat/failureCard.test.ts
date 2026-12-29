/** The failure card's model picker: there for a model that can't answer, and on a card that asks for a plan only with a model server of the person's own to pick. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Provider, Thread } from '@appubot/protocol';
import { turnFailure } from '@appubot/chat-core';

vi.mock('./ComposerBar', () => ({ ThreadModelPicker: () => createElement('i', { 'data-picker': '' }) }));
const { FixCard } = await import('./FailureCard');
const { useStore } = await import('../../lib/store');

const first = useStore.getInitialState();
const before = first.providers;
afterEach(() => { first.providers = before; });

const card = (stopReason: string | undefined, ...ids: string[]) => {
  first.providers = ids.map((id) => ({ id, name: id }) as Provider);
  const f = turnFailure('The requested model is not supported', { botName: 'Olive', stopReason });
  return renderToStaticMarkup(createElement(FixCard, { f, fixes: f.fixes, thread: { id: 't', botId: 'b' } as Thread, provider: undefined, busy: false, onRetry: () => {} }));
};

describe('the failure card’s model picker', () => {
  it('isn’t on a card that asks for a plan: the title and the button are all of it', () => {
    const html = card('plan_required', 'appubot-ai', 'claude-code');
    expect(html).not.toContain('data-picker');
    expect(html.replace(/<[^>]*>/g, '')).toBe('Join a plan to chat with OliveChoose a plan');
  });

  it('is there with a model server of the person’s own, which answers without a plan', () => {
    expect(card('plan_required', 'appubot-ai', 'endpoint:home')).toContain('data-picker');
  });

  it('stays on every other failure that another model fixes', () => {
    expect(card(undefined, 'appubot-ai')).toContain('data-picker');
  });
});
