/** Turning sponsored cards off in the web app: the account's view says so at once, also when a read was under way. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as { window?: unknown; location?: unknown; document?: unknown };
g.location ??= { search: '', hash: '', pathname: '/', origin: 'https://web.test' };
g.window ??= { addEventListener() {}, removeEventListener() {}, location: g.location };
g.document = { visibilityState: 'visible', documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const { createWebCore } = await import('./webCore');

describe('sponsored cards’ switch on the web', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const start = async (said?: 'on' | 'off') => {
    const now: { said?: 'on' | 'off' } = { said };
    const overview = vi.fn(async () => ({ account: { id: 'a' }, computer: { state: 'none' }, teams: [], ...(now.said ? { sponsored: now.said } : {}) }));
    const setSponsored = vi.fn(async (_on: boolean) => ({ ok: true as const }));
    const core = createWebCore();
    Object.assign(core, { api: { overview, catalog: async () => { throw new Error('none'); }, setSponsored }, wireFor: async () => undefined });
    core.connect();
    await vi.advanceTimersByTimeAsync(0);
    const cards = async () => (await core.call('cloudAccount.status', {})).sponsored;
    return { core, now, overview, setSponsored, cards };
  };

  it('follows what the account says: none any more once it is on a plan', async () => {
    const { core, now, cards } = await start('off');
    expect(await cards()).toBe('off');
    now.said = 'on';
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await core.call('cloudAccount.status', { refresh: true })).sponsored).toBe('on');
    now.said = undefined;
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await core.call('cloudAccount.status', { refresh: true })).sponsored).toBeUndefined();
    core.close();
  });

  it('off and on again, each kept by the backend first', async () => {
    const { core, setSponsored, cards } = await start('on');
    expect(await cards()).toBe('on');
    await core.call('cloudAccount.setSponsored', { on: false });
    expect(setSponsored).toHaveBeenLastCalledWith(false);
    expect(await cards()).toBe('off');
    await core.call('cloudAccount.setSponsored', { on: true });
    expect(await cards()).toBe('on');
    core.close();
  });

  it('a read answered before the change doesn’t turn them back on', async () => {
    const { core, overview, cards } = await start('on');
    await vi.advanceTimersByTimeAsync(30_000);
    let answer = (_: unknown): void => undefined;
    overview.mockImplementationOnce(() => new Promise((r) => { answer = r as never; }));
    void core.call('cloudAccount.status', { refresh: true });
    const set = core.call('cloudAccount.setSponsored', { on: false });
    await vi.advanceTimersByTimeAsync(0);
    answer({ account: { id: 'a' }, computer: { state: 'none' }, teams: [], sponsored: 'on' });
    await set;
    expect(await cards()).toBe('off');
    core.close();
  });

  it('a refusal changes nothing', async () => {
    const { core, setSponsored, cards } = await start('on');
    setSponsored.mockRejectedValueOnce(new Error('no'));
    await expect(core.call('cloudAccount.setSponsored', { on: false })).rejects.toBeTruthy();
    expect(await cards()).toBe('on');
    core.close();
  });
});
