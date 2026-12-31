/**
 * The web app's screen of a computer on demand that is still on its way: the backend's `not_ready` reaches the window
 * as itself, so the screen waits for the computer (brainSandbox.ts `sandboxLink`) instead of failing.
 */
import { describe, expect, it, vi } from 'vitest';

const g = globalThis as { window?: unknown; location?: unknown; document?: unknown };
g.location ??= { search: '', hash: '', pathname: '/', origin: 'https://web.test' };
g.window ??= { addEventListener() {}, removeEventListener() {}, location: g.location };
g.document ??= { visibilityState: 'visible', documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const { CloudApiError } = await import('@appubot/client');
const { createWebCore } = await import('./webCore');

describe('a computer on demand on the web', () => {
  it('a shared plan’s is asked for by its account, and no other team’s', async () => {
    const core = createWebCore();
    const sandboxStart = vi.fn(async () => ({ phase: 'starting' }));
    Object.assign(core, { view: { signedIn: true, paired: false, account: { id: 'a' }, teams: [{ team: { id: 'acc_sam' }, paired: false, brain: true }, { team: { id: 'acme' }, paired: true }] }, api: { sandboxStart } });
    await core.call('cloudAccount.sandboxStart', { botId: 'b1', team: 'acc_sam' });
    expect(sandboxStart).toHaveBeenCalledWith({ botId: 'b1' }, 'acc_sam');
    await expect(core.call('cloudAccount.sandboxStart', { team: 'acme' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(core.call('cloudAccount.sandboxStart', {})).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('the account read says which shared plans’ bots run in the cloud', async () => {
    const core = createWebCore();
    const team = { id: 'acc_sam', name: 'Sam' };
    Object.assign(core, { api: { overview: async () => ({ account: { id: 'a', teams: [team] }, computer: { state: 'none' }, teams: [{ team, computer: { state: 'stopped' }, brain: true }] }), catalog: async () => { throw new Error('none'); } } });
    const v = await core.call('cloudAccount.status', { refresh: true });
    expect(v.teams).toEqual([{ team, computer: { state: 'stopped' }, paired: false, brain: true }]);
  });

  it('one that isn’t ready says so by its code; any other refusal is the account’s', async () => {
    const core = createWebCore();
    let refusal = new CloudApiError('not_ready', 'The computer isn’t ready yet.', 409);
    Object.assign(core, { view: { signedIn: true, paired: false, brain: true, brainWire: true, account: { id: 'a' } }, api: { sandboxScreen: vi.fn(async () => { throw refusal; }) } });
    await expect(core.call('cloudAccount.sandboxScreen', { id: 'c1' })).rejects.toMatchObject({ code: 'not_ready', message: 'The computer isn’t ready yet.' });
    refusal = new CloudApiError('internal', 'The cloud is busy.', 500);
    await expect(core.call('cloudAccount.sandboxScreen', { id: 'c1' })).rejects.toMatchObject({ code: 'cloud_error' });
  });
});
