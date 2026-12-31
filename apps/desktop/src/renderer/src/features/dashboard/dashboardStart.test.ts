// @vitest-environment happy-dom
/**
 * The Dashboard with no cards: its button opens the chat of the bot last open with a request in the message box, never
 * sent, after what was already typed there and once however often it is pressed; with no bots it opens New bot. The
 * chat's box shows it when the chat comes back from behind the page, and keeps it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Activity, act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BotSchema, type Dashboard } from '@appubot/protocol';

const rpc = vi.hoisted(() => vi.fn(async (_method: string): Promise<unknown> => undefined));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), rpc }));

const { getState, setState } = await import('../../lib/store');
const { drafts } = await import('../chat/drafts');
const { Composer } = await import('../chat/Composer');
const { DashboardView } = await import('./DashboardView');
const { draftTo } = await import('../chat/draftTo');

const DRAFT = 'Help me set up my Dashboard. Ask me what I want to see on it, then add the cards.';
const bot = (id: string, name: string) => BotSchema.parse({ id, slug: id, name, providerId: 'claude-code', workspace: '/w', createdAt: 1, updatedAt: 1 });
const card = { id: 'c1', kind: 'note', title: 'Plan', data: { text: 'Ship it' }, w: 1, h: 1, updatedAt: 1 };

let root: Root;
let host: HTMLDivElement;
const show = async (cards: unknown[], state: object) => {
  const board = { cards } as Dashboard;
  rpc.mockImplementation(async (m) => (m === 'dashboard.get' ? board : undefined));
  setState({ remembered: { dashboard: { at: 1, value: board } }, threads: [], selectedThreadId: null, selectedGroupId: null, mainPage: 'dashboard', modal: null, ...state } as never);
  await act(async () => { root.render(createElement(DashboardView)); });
};
const press = async () => { await act(async () => { host.querySelector<HTMLButtonElement>('.empty-page button')!.click(); }); };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  rpc.mockClear();
  for (const k of ['bot:b1', 'bot:b2']) drafts.delete(k);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  host.remove();
});

describe('the Dashboard with no cards', () => {
  it('opens the chat of the bot last open with the request in its box, not sent', async () => {
    await show([], { bots: [bot('b1', 'Appu'), bot('b2', 'Ledger')], selectedBotId: 'b2' });
    expect(host.querySelector('.empty-page button')!.textContent).toBe('Ask Ledger');
    await press();
    expect(getState().selectedBotId).toBe('b2');
    expect(getState().mainPage).toBeNull();
    expect(drafts.get('bot:b2')).toBe(DRAFT);
    expect(rpc.mock.calls.some(([m]) => m === 'chat.send')).toBe(false);
  });

  it('keeps what was typed there and adds the request once', async () => {
    drafts.set('bot:b1', 'Hello');
    await show([], { bots: [bot('b1', 'Appu')], selectedBotId: 'b1' });
    await press();
    await press();
    expect(drafts.get('bot:b1')).toBe(`Hello\n\n${DRAFT}`);
  });

  it('offers a new bot when there is none', async () => {
    await show([], { bots: [], selectedBotId: null });
    expect(host.querySelector('.empty-page button')!.textContent).toBe('New bot');
    await press();
    expect(getState().modal).toEqual({ kind: 'new-bot' });
  });

  it('is gone once there is a card', async () => {
    await show([card], { bots: [bot('b1', 'Appu')], selectedBotId: 'b1' });
    expect(host.querySelector('.empty-page')).toBeNull();
    expect(host.querySelector('.dash-grid')).toBeTruthy();
  });
});

describe('the message box behind a page', () => {
  it('shows and keeps a request left for it', async () => {
    setState({ bots: [bot('b1', 'Appu')], threads: [] } as never);
    const box = (mode: 'visible' | 'hidden') => createElement(Activity, { mode, children: createElement(Composer, { bot: bot('b1', 'Appu'), draftKey: 'bot:b1', onSend: async () => true } as never) });
    await act(async () => { root.render(box('visible')); });
    await act(async () => { root.render(box('hidden')); });
    drafts.set('bot:b1', DRAFT);
    await act(async () => { root.render(box('visible')); });
    expect(host.querySelector('textarea')!.value).toBe(DRAFT);
    expect(drafts.get('bot:b1')).toBe(DRAFT);
  });

  it('shows a request that comes while it is open, after the words in it', async () => {
    setState({ bots: [bot('b1', 'Appu')], threads: [], selectedThreadId: null } as never);
    drafts.set('bot:b1', 'Hello');
    await act(async () => { root.render(createElement(Composer, { bot: bot('b1', 'Appu'), draftKey: 'bot:b1', onSend: async () => true } as never)); });
    await act(async () => { draftTo('b1', DRAFT); });
    expect(host.querySelector('textarea')!.value).toBe(`Hello\n\n${DRAFT}`);
    expect(rpc.mock.calls.some(([m]) => m === 'chat.send')).toBe(false);
  });
});
