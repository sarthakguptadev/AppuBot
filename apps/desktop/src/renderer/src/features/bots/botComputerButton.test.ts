// @vitest-environment happy-dom
/**
 * The round button at the end of a chat's header while its bot has a computer: there from its start until it is let go,
 * saying which, in step with the side panel's row, and open to the live screen in one press (a list with several).
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BotSchema, type SandboxComputer } from '@appubot/protocol';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('./BotHero', () => ({ BotHero: () => null }));

const { setState } = await import('../../lib/store');
const { useCloudLink } = await import('../cloud/cloudClient');
const { useCloud } = await import('../cloud/cloudAccount');
const { useCloudDesktop, closeCloudDesktop } = await import('../cloud/DesktopView');
const { useSandbox } = await import('../brain/brainSandbox');
const { ChatHeader } = await import('../chat/ChatHeader');
const { RightPanel } = await import('../../components/layout/RightPanel');
const { useDemandComputers } = await import('./BotComputerRows');
const { BotComputerButton } = await import('./BotComputerButton');

const bot = (id: string, name: string) => BotSchema.parse({ id, slug: id, name, providerId: 'claude-code', workspace: '/w', createdAt: 0, updatedAt: 0 });
const ada = bot('ada', 'Ada');
const ben = bot('ben', 'Ben');
const box = (o: Partial<SandboxComputer> = {}) => ({ id: 'c1', phase: 'ready', size: '2x4', startedAt: 1, botId: 'ada', botName: 'Ada', ...o }) as SandboxComputer;
/** a group's room, by its bots alone */
const Room = () => createElement(BotComputerButton, { computers: useDemandComputers([ada, ben]) });

let root: Root;
let host: HTMLElement;
const button = () => host.querySelector<HTMLButtonElement>('.chat-computer');
const says = () => button()?.getAttribute('aria-label') ?? null;
const row = () => [...host.querySelectorAll('.panel-row')].map((r) => r.textContent!).find((x) => x.includes('’s computer')) ?? null;
const has = (...computers: SandboxComputer[]) => act(async () => useSandbox.setState({ status: { phase: 'ready' }, computers: { computers, max: 3 } } as never));
const show = (...els: Parameters<Root['render']>[0][]) => act(async () => root.render(els.length > 1 ? createElement('div', null, ...(els as never[])) : els[0]));

beforeEach(async () => {
  setState({ bots: [ada, ben], groups: [], threads: [], pendingPermissions: [], unread: {}, computer: null, system: null, selectedBotId: 'ada', selectedGroupId: null, mainPage: null, rightOpen: true, rightTab: 'overview' } as never);
  useCloudLink.setState({ computer: 'cloud', team: undefined, conn: 'connected', error: undefined } as never);
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } } as never);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await show(createElement(ChatHeader, { bot: ada, thread: undefined }), createElement(RightPanel));
});
afterEach(async () => {
  await act(async () => root.unmount());
  useSandbox.setState({ status: null, computers: null });
  useCloud.setState({ view: null });
  useCloudLink.setState({ computer: 'local', conn: 'idle', error: undefined } as never);
  closeCloudDesktop();
  document.body.innerHTML = '';
});

describe('the computer’s button over a chat', () => {
  it('comes with the computer’s start and goes when it is let go, in step with the side panel’s row', async () => {
    expect([says(), row()]).toEqual([null, null]);
    await has(box({ phase: 'starting' }));
    expect([says(), row()]).toEqual(['Ada’s computer · Starting', 'Ada’s computerStarting']);
    expect(button()!.hasAttribute('data-live')).toBe(false);
    await has(box({ busy: true }));
    expect([says(), row()]).toEqual(['Ada’s computer · On', 'Ada’s computerOn']);
    expect(button()!.hasAttribute('data-live')).toBe(true);
    // between the bot's answers nothing runs on it, and it is on all the same
    await has(box({ busy: false, endsAt: 9 }));
    expect([says(), row()]).toEqual(['Ada’s computer · On', 'Ada’s computerOn']);
    await has(box({ phase: 'saving' }));
    expect([says(), row()]).toEqual([null, null]);
  });

  it('is gone when the computer did not start, and is not there for another bot’s', async () => {
    await has(box({ phase: 'none', error: { code: 'failed', message: 'It didn’t start.' } }));
    expect([says(), row()]).toEqual([null, null]);
    await has(box({ botId: 'ben' }));
    expect([says(), row()]).toEqual([null, null]);
  });

  it('does not say that it is on once the app lost its connection, and keeps quiet about a short drop', async () => {
    vi.useFakeTimers();
    await has(box());
    await act(async () => useCloudLink.setState({ conn: 'reconnecting' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(says()).toBe('Ada’s computer · On');
    // a chat opened meanwhile doesn't start the wait over
    await act(async () => root.unmount());
    root = createRoot(host);
    await show(createElement(ChatHeader, { bot: ada, thread: undefined }), createElement(RightPanel));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect([says(), row()]).toEqual(['Ada’s computer · Reconnecting…', 'Ada’s computerReconnecting…']);
    expect(button()!.hasAttribute('data-live')).toBe(false);
    await act(async () => useCloudLink.setState({ conn: 'closed' }));
    expect([says(), row()]).toEqual(['Ada’s computer · Offline', 'Ada’s computerOffline']);
    await act(async () => useCloudLink.setState({ conn: 'connected' }));
    expect([says(), row()]).toEqual(['Ada’s computer · On', 'Ada’s computerOn']);
    vi.useRealTimers();
  });

  it('opens the bot’s screen in one press', async () => {
    await has(box());
    await act(async () => button()!.click());
    expect(useCloudDesktop.getState()).toMatchObject({ open: true, sandbox: 'c1', screen: 'ada' });
  });

  it('stands for the bot’s browser too, which is a window of that screen', async () => {
    const browser = () => host.querySelector('.chat-identity [aria-label="Browser"]');
    await act(async () => setState({ computer: { browsers: [{ botId: 'ada', state: 'on' }] } } as never));
    expect(browser()).not.toBeNull();
    await has(box());
    expect([browser(), says()]).toEqual([null, 'Ada’s computer · On']);
  });

  it('lets the person pick with several, each by its number', async () => {
    await has(box(), box({ id: 'c2', number: 2, phase: 'starting' }));
    expect(says()).toBe('Computers · On');
    await act(async () => button()!.click());
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((x) => x.textContent)).toEqual(['Ada’s computerOn', 'Ada 2’s computerStarting']);
    await act(async () => items[1]!.click());
    expect(useCloudDesktop.getState()).toMatchObject({ open: true, sandbox: 'c2', screen: 'ada' });
  });

  it('covers a room’s bots', async () => {
    await show(createElement(Room));
    await has(box({ id: 'c3', botId: 'ben', botName: 'Ben' }), box({ id: 'c4', botId: 'zoe' }));
    expect(says()).toBe('Ben’s computer · On');
    await act(async () => button()!.click());
    expect(useCloudDesktop.getState()).toMatchObject({ open: true, sandbox: 'c3', screen: 'ben' });
  });

  it('is not there for a computer that always is', async () => {
    await act(async () => useCloud.setState({ view: { signedIn: true, paired: true, state: 'running', computer: { state: 'running' } } } as never));
    await has(box());
    expect(says()).toBeNull();
  });
});
