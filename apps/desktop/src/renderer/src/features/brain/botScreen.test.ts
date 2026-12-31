// @vitest-environment happy-dom
/**
 * Which screen of a bot's computer shows: the one its bot works on, from every way in, and the computer's first one
 * for a lesson, an agent's sign-in, a computer that is no bot's, or a bot's screen that can't be had.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { SandboxComputer } from '@appubot/protocol';

const sockets: FakeSocket[] = [];
class FakeSocket extends EventTarget {
  static OPEN = 1;
  readyState = 1;
  binaryType = 'arraybuffer';
  constructor(readonly url: string) { super(); sockets.push(this); }
  send(): void { /* the computer hears it */ }
  close(): void { this.readyState = 3; }
  /** the computer says why and closes for good */
  refuse(): void { this.readyState = 3; this.dispatchEvent(Object.assign(new Event('close'), { code: 4404 })); clients.at(-1)!.dispatchEvent(new CustomEvent('disconnect', { detail: { clean: true } })); }
}
const clients: FakeRfb[] = [];
class FakeRfb extends EventTarget {
  viewOnly = true;
  constructor() { super(); clients.push(this); }
  disconnect(): void { /* gone */ }
}
vi.mock('@novnc/novnc', () => ({ default: FakeRfb }));

const started: unknown[] = [];
let list: SandboxComputer[] = [];
vi.mock('../cloud/cloudAccount', async (orig) => ({
  ...(await orig<typeof import('../cloud/cloudAccount')>()),
  desktopLink: async (_team: string | undefined, id: string | undefined) => ({ websocketUrl: `wss://${id}.test/websockify?t=1`, expiresAt: 0 }),
}));
vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  localGateway: () => ({
    call: async (method: string, params: { botId?: string }) => {
      if (method === 'cloudAccount.sandboxStart') { started.push(params.botId ?? null); list = [...list, computer('new', params.botId)]; }
      return method === 'cloudAccount.sandboxComputers' ? { computers: list, max: 3 } : { phase: 'ready' };
    },
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.stubGlobal('WebSocket', FakeSocket);

const computer = (id: string, botId?: string, number?: number): SandboxComputer => ({ id, phase: 'ready', size: '2x4', startedAt: 1, ...(botId ? { botId, botName: botId } : {}), ...(number ? { number } : {}) }) as SandboxComputer;

const { useCloud } = await import('../cloud/cloudAccount');
const { closeCloudDesktop, useCloudDesktop } = await import('../cloud/DesktopView');
const { releaseScreen, retryScreen, useScreen, wantScreen } = await import('../cloud/screenSession');
const { ComputerPanel } = await import('../cloud/ComputerPanel');
const { useCloudLink } = await import('../cloud/cloudClient');
const { SandboxList, openBotComputer } = await import('./SandboxList');
const { useSandbox } = await import('./brainSandbox');

const opened = () => { const { open, screen, sandbox, teach, signIn } = useCloudDesktop.getState(); return { open, screen, sandbox, teach, signIn }; };
const has = (...all: SandboxComputer[]) => { list = all; useSandbox.setState({ computers: { computers: all, max: 3 }, status: { phase: 'ready' } as never }); };
const asked = () => sockets.map((s) => new URL(s.url).host.split('.')[0] + ':' + (new URL(s.url).searchParams.get('screen') ?? 'first'));

let root: Root | undefined;
const draw = async (what: () => React.ReactNode): Promise<HTMLElement> => {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root!.render(createElement(what as never)));
  return host;
};

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0; clients.length = 0; started.length = 0;
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } });
  useCloudLink.setState({ conn: 'connected', team: undefined, error: undefined });
});
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  for (const k of ['viewer', 'panel', 'test']) releaseScreen(k);
  vi.advanceTimersByTime(60_000);
  closeCloudDesktop();
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('a bot’s computer opened', () => {
  it('shows the bot’s own screen, on its own computer', async () => {
    has(computer('c1', 'ada'), computer('c2', 'scout'));
    await openBotComputer('scout');
    expect(opened()).toMatchObject({ open: true, sandbox: 'c2', screen: 'scout' });
  });

  it('is started first where it has none, then shows the bot’s screen before the bot did anything on it', async () => {
    has(computer('c1', 'ada'));
    await openBotComputer('scout');
    expect(started).toEqual(['scout']);
    expect(opened()).toMatchObject({ sandbox: 'new', screen: 'scout' });
  });

  it('a lesson is on its first screen, where it is recorded, and a sign-in on the computer that is no bot’s', async () => {
    has(computer('c1', 'ada'), computer('c2', 'scout'), computer('c3'));
    await openBotComputer('ada', { teach: true });
    expect(opened()).toMatchObject({ sandbox: 'c1', screen: undefined, teach: true });
    await openBotComputer(null, { signIn: 'Cursor' });
    expect(opened()).toMatchObject({ sandbox: 'c3', screen: undefined, signIn: 'Cursor' });
  });

  it('from the list: each bot’s screen, a bot’s second computer’s too, and the first screen of one that is no bot’s', async () => {
    has(computer('c1', 'scout'), computer('c2', 'scout', 2), computer('c3'));
    const host = await draw(SandboxList);
    const rows = [...host.querySelectorAll<HTMLButtonElement>('button.flex-1')];
    const seen = [];
    for (const r of rows) { await act(async () => r.click()); seen.push([opened().sandbox, opened().screen]); }
    expect(seen).toEqual([['c1', 'scout'], ['c2', 'scout'], ['c3', undefined]]);
  });

  it('the list says whose each is, never its time, credits or size', async () => {
    has({ ...computer('c1', 'scout'), credits: 1.42 }, { ...computer('c2', 'ada'), phase: 'starting' }, { ...computer('c3'), phase: 'none', error: { code: 'failed', message: 'It didn’t start.' } });
    const host = await draw(SandboxList);
    expect([...host.querySelectorAll('button.flex-1')].map((r) => r.textContent)).toEqual(['scout', 'adaStarting', 'Cloud computerCouldn’t start']);
    expect(host.querySelector('h2')!.parentElement!.textContent).not.toMatch(/credit|vCPU|of 3/);
  });

  it('the panel’s preview and its full size show the screen of that computer’s own bot, whoever is selected', async () => {
    has(computer('c2', 'scout'));
    const host = await draw(ComputerPanel);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(asked()).toEqual(['c2:scout']);
    await act(async () => host.querySelector<HTMLButtonElement>('.cursor-zoom-in')!.click());
    expect(opened()).toMatchObject({ sandbox: 'c2', screen: 'scout' });
  });
});

describe('a bot’s screen that can’t be had', () => {
  it('the computer’s first is shown in its place, not an error, and the bot’s is asked for again on the next try', async () => {
    wantScreen('test', { full: true, screen: 'scout', sandbox: 'c2' });
    await vi.advanceTimersByTimeAsync(10);
    sockets[0]!.refuse();
    await vi.advanceTimersByTimeAsync(10);
    expect(asked()).toEqual(['c2:scout', 'c2:first']);
    clients.at(-1)!.dispatchEvent(new Event('connect'));
    expect(useScreen.getState()).toMatchObject({ phase: 'connected', why: '' });
    retryScreen();
    await vi.advanceTimersByTimeAsync(10);
    expect(asked().at(-1)).toBe('c2:scout');
  });

  it('a first screen that is refused as well says so', async () => {
    wantScreen('test', { full: true, screen: 'scout', sandbox: 'c2' });
    await vi.advanceTimersByTimeAsync(10);
    sockets[0]!.refuse();
    await vi.advanceTimersByTimeAsync(10);
    sockets[1]!.refuse();
    await vi.advanceTimersByTimeAsync(10);
    expect(sockets).toHaveLength(2);
    expect(useScreen.getState().phase).toBe('failed');
  });
});
