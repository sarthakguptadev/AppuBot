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

  const start = async (said?: boolean) => {
    const now = { off: said };
    const overview = vi.fn(async () => ({ account: { id: 'a' }, computer: { state: 'none' }, teams: [], ...(now.off ? { sponsoredOff: true } : {}) }));
    const setSponsored = vi.fn(async (_on: boolean) => ({ ok: true as const }));
    const core = createWebCore();
    Object.assign(core, { api: { overview, catalog: async () => { throw new Error('none'); }, setSponsored }, wireFor: async () => undefined });
    core.connect();
    await vi.advanceTimersByTimeAsync(0);
    const off = async () => (await core.call('cloudAccount.status', {})).sponsoredOff;
    return { core, now, overview, setSponsored, off };
  };

  it('follows what the account says', async () => {
    const { core, off } = await start(true);
    expect(await off()).toBe(true);
    core.close();
  });

  it('off and on again, each kept by the backend first', async () => {
    const { core, setSponsored, off } = await start();
    expect(await off()).toBeUndefined();
    await core.call('cloudAccount.setSponsored', { on: false });
    expect(setSponsored).toHaveBeenLastCalledWith(false);
    expect(await off()).toBe(true);
    await core.call('cloudAccount.setSponsored', { on: true });
    expect(await off()).toBeUndefined();
    core.close();
  });

  it('a read answered before the change doesn’t turn them back on', async () => {
    const { core, overview, off } = await start();
    await vi.advanceTimersByTimeAsync(30_000);
    let answer = (_: unknown): void => undefined;
    overview.mockImplementationOnce(() => new Promise((r) => { answer = r as never; }));
    void core.call('cloudAccount.status', { refresh: true });
    const set = core.call('cloudAccount.setSponsored', { on: false });
    await vi.advanceTimersByTimeAsync(0);
    answer({ account: { id: 'a' }, computer: { state: 'none' }, teams: [] });
    await set;
    expect(await off()).toBe(true);
    core.close();
  });

  it('a refusal changes nothing', async () => {
    const { core, setSponsored, off } = await start();
    setSponsored.mockRejectedValueOnce(new Error('no'));
    await expect(core.call('cloudAccount.setSponsored', { on: false })).rejects.toBeTruthy();
    expect(await off()).toBeUndefined();
    core.close();
  });
});
