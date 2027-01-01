/**
 * The brain's connection in the web app, where opening it again costs requests: kept over a short time away from the tab
 * with the brain told at once that the person left, closed after a while, opened again when it died meanwhile, and the
 * account, the credits and the plan read no more often than they can have changed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@appubot/protocol';

const seen = { state: 'visible', focus: true };
const on: Record<string, Set<() => void>> = {};
const events = { addEventListener: (k: string, fn: () => void) => { (on[k] ??= new Set()).add(fn); }, removeEventListener: (k: string, fn: () => void) => { on[k]?.delete(fn); } };
const g = globalThis as Record<string, unknown>;
g.document = { get visibilityState() { return seen.state; }, get hidden() { return seen.state === 'hidden'; }, hasFocus: () => seen.focus, documentElement: { toggleAttribute() {}, hasAttribute: () => false }, getElementById: () => ({}), ...events };
g.window = { ...events, location: { search: '', hash: '', pathname: '/' } };
const fire = (k: string): void => { for (const fn of on[k] ?? []) fn(); };
const hide = (): void => { seen.focus = false; fire('blur'); seen.state = 'hidden'; fire('visibilitychange'); };
const show = (): void => { seen.state = 'visible'; fire('visibilitychange'); seen.focus = true; fire('focus'); };

vi.mock('../../lib/platform', async (orig) => ({ ...(await orig<typeof import('../../lib/platform')>()), IS_WEB: true }));
vi.mock('../../lib/native', () => ({ native: () => ({ version: '1', atComputer: async () => seen.state === 'visible' && seen.focus }) }));
const asked: string[] = [];
const loads: boolean[] = [];
vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  localGateway: () => ({
    state: 'connected', snapshot: null, onAny: () => () => undefined, onState: () => () => undefined, close() {}, connect() {},
    call: async (method: string) => { asked.push(method); return method === 'cloudAccount.cacheGet' ? null : method === 'cloudAccount.credits' ? { left: 5, level: 'ok', month: null, bought: 0, restricted: [] } : {}; },
  }),
}));
vi.mock('./cloudAccount', async (orig) => {
  const real = await orig<typeof import('./cloudAccount')>();
  return { ...real, loadCloud: async (refresh?: boolean) => { loads.push(refresh === true); return real.useCloud.getState().view; } };
});

class FakeSocket {
  static all: FakeSocket[] = [];
  static dead = false;
  readyState = 0;
  said: { foreground: boolean }[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  constructor() { FakeSocket.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
  send(d: string) { if (d === 'ping') { queueMicrotask(() => this.onmessage?.({ data: 'pong' })); return; }
    const f = JSON.parse(d) as { type: string; id?: string; method?: string; params?: { foreground: boolean } };
    if (f.type === 'connect') {
      const say = { type: 'hello', ok: true, serverVersion: 'cloud', protocolVersion: PROTOCOL_VERSION, deviceId: 'd', role: 'owner', seq: 1, bootId: 'b', features: ['brain'], snapshot: { bots: [], threads: [], providers: [], pendingPermissions: [], computer: null, settings: {}, system: {}, devices: [], routines: [], channels: [], skills: [] } };
      queueMicrotask(() => this.onmessage?.({ data: JSON.stringify(say) }));
      return;
    }
    if (f.method === 'devices.presence') this.said.push(f.params!);
    if (!FakeSocket.dead) queueMicrotask(() => this.onmessage?.({ data: JSON.stringify({ type: 'res', id: f.id, ok: true, result: { ok: true } }) }));
  }
  event(event: string, payload: unknown) { this.onmessage?.({ data: JSON.stringify({ type: 'event', event, payload, seq: 2 }) }); }
  drop() { this.readyState = 3; this.onclose?.({ code: 1006, reason: '' }); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code: 1000, reason: '' }); }
}
g.WebSocket = FakeSocket;

const { setWebBrainTransport } = await import('../brain/brainWire');
const { setWebBrainStatusSource } = await import('../brain/webBrainStatus');
const { loadCredits, openCredits, useCreditsStore } = await import('../brain/credits');
const { forgetCloud, switchComputer, useCloudLink, watchCloudVisibility } = await import('./cloudClient');
const { useCloud } = await import('./cloudAccount');

const M = 60_000;
let tickets = 0;
let health = 200;
const status = vi.fn(async () => ({ enabled: true }) as never);
setWebBrainStatusSource(status);
let off = (): void => undefined;

beforeEach(async () => {
  vi.useFakeTimers();
  seen.state = 'visible'; seen.focus = true;
  tickets = 0; health = 200; FakeSocket.all.length = 0; FakeSocket.dead = false; asked.length = 0; loads.length = 0; status.mockClear();
  useCreditsStore.setState({ account: null, credits: null });
  setWebBrainTransport(() => ({ base: 'https://web.test/app', deviceId: () => 'dev_web1', socketUrl: async () => { tickets++; return 'wss://web.test/ws'; }, fetch: async () => new Response(null, { status: health }) }));
  useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true, account: { id: 'a' } } as never, supported: true });
  off = watchCloudVisibility();
  await switchComputer('cloud');
  await vi.advanceTimersByTimeAsync(10);
  expect(useCloudLink.getState().conn).toBe('connected');
});
afterEach(() => { off(); forgetCloud(); vi.useRealTimers(); });

const reads = (): string[] => asked.filter((m) => !/cache/.test(m));

describe('the web app’s connection to the brain', () => {
  it('opens with one read of each, the account taken as it was just read', () => {
    expect(tickets).toBe(1);
    expect(reads().sort()).toEqual(['cloudAccount.credits', 'cloudAccount.sandbox', 'cloudAccount.sandboxComputers']);
    expect(status).toHaveBeenCalledTimes(1);
    expect(loads).toEqual([false]);
  });

  it('signs out here once its sign-in was ended from another device, and stays when only the device was removed', async () => {
    const removed = () => FakeSocket.all.at(-1)!.onmessage?.({ data: JSON.stringify({ type: 'hello', ok: false, code: 'revoked', error: 'This device was removed. Sign in again to use it.' }) });
    removed();
    await vi.advanceTimersByTimeAsync(3000);
    expect(useCloudLink.getState().conn).toBe('unauthorized');
    expect(asked).not.toContain('cloudAccount.signOut');
    forgetCloud();
    await switchComputer('cloud');
    await vi.advanceTimersByTimeAsync(10);
    expect(useCloudLink.getState().conn).toBe('connected');
    health = 401;
    removed();
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked.filter((m) => m === 'cloudAccount.signOut')).toHaveLength(1);
  });

  it('a short time away keeps it: nothing asked again, and the brain told at once that the person left and came back', async () => {
    const ws = FakeSocket.all[0]!;
    asked.length = 0; loads.length = 0; status.mockClear(); ws.said.length = 0;
    hide();
    await vi.advanceTimersByTimeAsync(4 * M);
    expect(ws.said).toEqual([{ foreground: false, desk: true }]);
    show();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(ws.said.at(-1)).toMatchObject({ foreground: true });
    expect([tickets, FakeSocket.all.length]).toEqual([1, 1]);
    expect(reads()).toEqual([]);
    expect(status).not.toHaveBeenCalled();
    expect(loads).toEqual([]);
  });

  it('a long one closes it without asking anything, and the return opens a new one', async () => {
    asked.length = 0; loads.length = 0;
    hide();
    await vi.advanceTimersByTimeAsync(6 * M);
    expect(FakeSocket.all[0]!.readyState).toBe(3);
    expect(reads()).toEqual([]);
    expect(loads).toEqual([]);
    show();
    await vi.advanceTimersByTimeAsync(10);
    expect(tickets).toBe(2);
    expect(useCloudLink.getState().conn).toBe('connected');
    expect(reads()).toContain('cloudAccount.credits');
  });

  it('after a sleep, when no timer ran, the old socket is replaced at once', async () => {
    hide();
    vi.setSystemTime(Date.now() + 60 * M);
    show();
    await vi.advanceTimersByTimeAsync(10);
    expect(tickets).toBe(2);
    expect(useCloudLink.getState().conn).toBe('connected');
  });

  it('one that died without a word is noticed on the return and replaced', async () => {
    hide();
    await vi.advanceTimersByTimeAsync(M);
    FakeSocket.dead = true;
    show();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tickets).toBe(1);
    FakeSocket.dead = false;
    await vi.advanceTimersByTimeAsync(6_000);
    expect(tickets).toBe(2);
    expect(useCloudLink.getState().conn).toBe('connected');
  });

  it('dropped while hidden: no ticket until the person is back', async () => {
    hide();
    FakeSocket.all[0]!.drop();
    await vi.advanceTimersByTimeAsync(4 * M);
    expect(tickets).toBe(1);
    show();
    await vi.advanceTimersByTimeAsync(10);
    expect(tickets).toBe(2);
    expect(useCloudLink.getState().conn).toBe('connected');
  });
});

describe('the web app’s Usage Credits', () => {
  it('a page that opens takes the balance just read or told, and asks after a chat went on', async () => {
    const ws = FakeSocket.all[0]!;
    asked.length = 0;
    await openCredits();
    expect(reads()).toEqual([]);
    ws.event('credits.updated', { left: 3, level: 'ok', month: null, bought: 0, restricted: [] });
    expect(useCreditsStore.getState().credits?.left).toBe(3);
    await openCredits();
    expect(reads()).toEqual([]);
    ws.event('message.reactions', { threadId: 't', messageId: 'm', reactions: [] });
    await openCredits();
    expect(reads()).toEqual(['cloudAccount.credits']);
    await vi.advanceTimersByTimeAsync(31_000);
    await openCredits();
    await loadCredits();
    expect(reads()).toHaveLength(3);
  });
});

describe('the web app refused by the brain', () => {
  it('reads the plan, which says whether the free week is over', async () => {
    forgetCloud();
    // past every read the tests before made on their own clocks
    vi.setSystemTime(Date.now() + 24 * 60 * M);
    status.mockClear();
    const { TicketRefused } = await import('@appubot/client');
    setWebBrainTransport(() => ({ base: 'https://web.test/app', deviceId: () => 'dev_web1', socketUrl: async () => { throw new TicketRefused('free_ended', 'Choose a plan.'); }, fetch: async () => new Response() }));
    await switchComputer('cloud');
    await vi.advanceTimersByTimeAsync(10);
    expect(useCloudLink.getState().conn).toBe('unauthorized');
    expect(status).toHaveBeenCalledTimes(1);
    // it waits for the account to change: no tries, and no reads with them
    await vi.advanceTimersByTimeAsync(20 * M);
    expect(status).toHaveBeenCalledTimes(1);
  });
});
