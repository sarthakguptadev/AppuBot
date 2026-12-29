/** After a checkout the web app shows the new plan by itself: the payment reaches the account a little after the person is back. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as { window?: unknown; location?: unknown; document?: unknown };
g.location ??= { search: '', hash: '', pathname: '/', origin: 'https://web.test' };
g.window ??= { addEventListener() {}, removeEventListener() {}, location: g.location };
const seen: { visibilityState: string; change?: () => void } = { visibilityState: 'visible' };
g.document = { get visibilityState() { return seen.visibilityState; }, documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener: (_: string, fn: () => void) => { seen.change = fn; }, removeEventListener() {} };

const { createWebCore } = await import('./webCore');
const { setWebBrainStatusSource } = await import('../features/brain/webBrainStatus');

const show = (v: 'visible' | 'hidden'): void => { seen.visibilityState = v; seen.change?.(); };

describe('a checkout on the web', () => {
  beforeEach(() => { vi.useFakeTimers(); seen.visibilityState = 'visible'; });
  afterEach(() => { vi.useRealTimers(); });

  const start = async () => {
    const free = { id: 'a' };
    const now: { account: Record<string, unknown> } = { account: free };
    const overview = vi.fn(async () => ({ account: now.account, computer: { state: 'none' }, teams: [], brain: true }));
    const core = createWebCore();
    const status = vi.fn(async () => ({ enabled: true }) as never);
    setWebBrainStatusSource(status);
    Object.assign(core, { api: { overview, catalog: async () => { throw new Error('none'); }, checkout: async () => ({ checkoutUrl: 'https://pay.test', sessionId: 's' }) }, wireFor: async () => undefined, openPush: () => undefined });
    core.connect();
    await vi.advanceTimersByTimeAsync(0);
    await core.call('cloudAccount.checkout', { plan: 'starter', interval: 'monthly' });
    const plan = async () => (await core.call('cloudAccount.status', {})).account?.plan;
    return { core, now, overview, status, plan };
  };

  it('shows the plan a payment brought after the person was back, then stops asking', async () => {
    const { core, now, overview, status, plan } = await start();
    show('hidden');
    overview.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(overview).not.toHaveBeenCalled();
    show('visible');
    now.account = { id: 'a', plan: 'starter', subscription: { status: 'pending' } };
    await vi.advanceTimersByTimeAsync(10_000);
    expect(status).not.toHaveBeenCalled();
    now.account = { id: 'a', plan: 'starter', interval: 'monthly', subscription: { status: 'active' } };
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await plan()).toBe('starter');
    // what the plan allows is read again with it
    expect(status).toHaveBeenCalledTimes(1);
    overview.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(overview).not.toHaveBeenCalled();
    core.close();
  });

  it('a failed payment made good on the billing page shows the same way', async () => {
    const { core, now, overview } = await start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    now.account = { id: 'a', plan: 'starter', subscription: { status: 'on_hold' } };
    await core.call('cloudAccount.status', { refresh: true });
    Object.assign((core as unknown as { api: object }).api, { portal: async () => ({ url: 'https://pay.test', expiresAt: 0 }) });
    await core.call('cloudAccount.portal', {});
    overview.mockClear();
    now.account = { id: 'a', plan: 'starter', subscription: { status: 'active' } };
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await core.call('cloudAccount.status', {})).account?.subscription?.status).toBe('active');
    core.close();
  });

  it('a checkout nobody paid is asked about for a few minutes, and again after the next return', async () => {
    const { core, overview } = await start();
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    overview.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(overview.mock.calls.length).toBeLessThanOrEqual(1);
    show('hidden');
    show('visible');
    overview.mockClear();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(overview.mock.calls.length).toBeGreaterThanOrEqual(5);
    core.close();
    overview.mockClear();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(overview).not.toHaveBeenCalled();
  });
});
