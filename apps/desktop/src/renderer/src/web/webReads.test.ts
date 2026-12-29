/**
 * What the web app asks the backend for (each ask counts against a daily limit): the account once for a real time away
 * from the tab, seldom while it is only open, no push for an account whose cloud is its brain, and the Marketplace's
 * lists once in a while.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as Record<string, unknown>;
g.location ??= { search: '', hash: '', pathname: '/', origin: 'https://web.test' };
const heard: Record<string, ((e: unknown) => void) | undefined> = {};
g.window = { addEventListener: (k: string, fn: (e: unknown) => void) => { heard[k] = fn; }, removeEventListener: (k: string) => { delete heard[k]; }, location: g.location };
const seen: { visibilityState: string; change?: () => void } = { visibilityState: 'visible' };
g.document = { get visibilityState() { return seen.visibilityState; }, documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener: (_: string, fn: () => void) => { seen.change = fn; }, removeEventListener() {} };
class Push {
  static OPEN = 1;
  static all: Push[] = [];
  readyState = 1;
  onclose: (() => void) | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  constructor(readonly url: string) { Push.all.push(this); }
  send(): void {}
  close(): void { this.readyState = 3; }
}
g.WebSocket = Push;

const { createWebCore } = await import('./webCore');
const { setWebBrainStatusSource } = await import('../features/brain/webBrainStatus');
const { createWebNative } = await import('./webNative');

const M = 60_000;
const show = (v: 'visible' | 'hidden'): void => { seen.visibilityState = v; seen.change?.(); };

describe('what an open tab asks', () => {
  beforeEach(() => { vi.useFakeTimers(); seen.visibilityState = 'visible'; Push.all.length = 0; });
  afterEach(() => { vi.useRealTimers(); });

  const start = async (over: Record<string, unknown> = { brain: true, computer: { state: 'none' } }) => {
    const overview = vi.fn(async () => ({ account: { id: 'a' }, teams: [], ...over }));
    setWebBrainStatusSource(async () => ({ enabled: true }) as never);
    const core = createWebCore();
    Object.assign(core, { api: { overview, catalog: async () => ({ plans: [] }) }, wireFor: async () => undefined });
    core.connect();
    await vi.advanceTimersByTimeAsync(0);
    expect(overview).toHaveBeenCalledTimes(1);
    overview.mockClear();
    return { core, overview };
  };

  it('a return after a real time away reads the account once, a glance at another tab nothing', async () => {
    const { core, overview } = await start();
    show('hidden');
    await vi.advanceTimersByTimeAsync(2_000);
    show('visible');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(overview).not.toHaveBeenCalled();
    show('hidden');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(overview).not.toHaveBeenCalled();
    show('visible');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(overview).toHaveBeenCalledTimes(1);
    core.close();
  });

  it('the people on the person’s own plan come with the account, and go when the plan takes nobody else', async () => {
    const people = { id: 'a', name: 'Sam', workspace: true, members: 2 };
    const { core, overview } = await start({ brain: true, computer: { state: 'none' }, workspace: people });
    expect((await core.call('cloudAccount.status', {})).workspace).toEqual(people);
    overview.mockResolvedValue({ account: { id: 'a' }, teams: [], brain: true, computer: { state: 'none' } } as never);
    await vi.advanceTimersByTimeAsync(M);
    expect((await core.call('cloudAccount.status', { refresh: true })).workspace).toBeUndefined();
    core.close();
  });

  it('an hour open reads it a few times, and a failed read is tried again soon', async () => {
    const { core, overview } = await start();
    await vi.advanceTimersByTimeAsync(60 * M);
    expect(overview.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(overview.mock.calls.length).toBeLessThanOrEqual(6);
    overview.mockRejectedValue(new Error('offline'));
    await vi.advanceTimersByTimeAsync(12 * M);
    overview.mockClear();
    await vi.advanceTimersByTimeAsync(4 * M);
    expect(overview).toHaveBeenCalledTimes(2);
    core.close();
  });

  it('a sign-out in another tab of this browser checks the session at once', async () => {
    const { core, overview } = await start();
    heard.storage?.({ key: 'appubot:web:settings' });
    expect(overview).not.toHaveBeenCalled();
    heard.storage?.({ key: 'appubot:web:signedOutAt' });
    expect(overview).toHaveBeenCalledTimes(1);
    core.close();
  });

  it('no push for an account whose cloud is its brain; one with a computer keeps it over a short time away', async () => {
    const brain = await start();
    expect(Push.all).toHaveLength(0);
    brain.core.close();
    const { core, overview } = await start({ computer: { state: 'running', computer: { id: 'c' } } });
    expect(Push.all).toHaveLength(1);
    show('hidden');
    await vi.advanceTimersByTimeAsync(M);
    show('visible');
    expect(Push.all).toHaveLength(1);
    show('hidden');
    await vi.advanceTimersByTimeAsync(6 * M);
    expect(Push.all[0]!.readyState).toBe(3);
    show('visible');
    expect(Push.all).toHaveLength(2);
    // its push gone, the account is read as often as before
    await vi.advanceTimersByTimeAsync(0);
    overview.mockClear();
    Push.all[1]!.readyState = 3;
    await vi.advanceTimersByTimeAsync(4 * M);
    expect(overview).toHaveBeenCalledTimes(2);
    core.close();
  });
});

describe('the Marketplace’s lists', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('are read once in half an hour; a missing one is left alone a few minutes, a failed one asked again', async () => {
    const skills = { version: 1, updatedAt: '2026-12-01', categories: [], skills: [] };
    let answer = (): Response => new Response(JSON.stringify(skills));
    const fetched = vi.fn(async (_path: string) => answer());
    vi.stubGlobal('fetch', fetched);
    const list = (kind: 'index' | 'skills') => createWebNative('1').directory!({ kind } as never).then(() => true, () => false);
    expect(await list('skills')).toBe(true);
    expect(await list('skills')).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(31 * M);
    answer = () => { throw new TypeError('offline'); };
    expect(await list('skills')).toBe(false);
    answer = () => new Response(JSON.stringify(skills));
    expect(await list('skills')).toBe(true);
    expect(fetched).toHaveBeenCalledTimes(3);
    fetched.mockClear();
    answer = () => new Response('', { status: 404 });
    expect(await list('index')).toBe(false);
    expect(await list('index')).toBe(false);
    expect(fetched.mock.calls.map((c) => c[0])).toEqual(['/bots/index.json', '/directory/index.json']);
    vi.advanceTimersByTime(6 * M);
    await list('index');
    expect(fetched).toHaveBeenCalledTimes(4);
  });
});
