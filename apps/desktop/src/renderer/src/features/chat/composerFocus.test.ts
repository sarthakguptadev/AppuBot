// @vitest-environment happy-dom
/** The message box takes the keyboard as its chat opens, but not from Settings, which can bring a chat up behind itself. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BotSchema } from '@appubot/protocol';

vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc: vi.fn(async () => undefined) }));

const { setState } = await import('../../lib/store');
const { Composer } = await import('./Composer');

const bot = BotSchema.parse({ id: 'b1', slug: 'b1', name: 'Appu', providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 });
let root: Root;
let host: HTMLDivElement;
let search: HTMLInputElement;
const show = () => act(async () => { root.render(createElement(Composer, { bot, draftKey: 'bot:b1', onSend: async () => true } as never)); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  search = document.body.appendChild(document.createElement('input'));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  setState({ bots: [bot], threads: [], selectedThreadId: null, settingsSection: null } as never);
  search.focus();
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  setState({ settingsSection: null });
  document.body.innerHTML = '';
});

describe('the message box and the keyboard', () => {
  it('takes it as its chat opens', async () => {
    await show();
    expect(document.activeElement).toBe(host.querySelector('textarea'));
  });

  it('leaves it with Settings when its chat comes up behind them', async () => {
    setState({ settingsSection: 'general' });
    await show();
    expect(host.querySelector('textarea')).toBeTruthy();
    expect(document.activeElement).toBe(search);
  });
});
