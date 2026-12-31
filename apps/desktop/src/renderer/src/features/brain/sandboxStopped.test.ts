/**
 * Open desktop on a computer on demand that can't start (screenSession.ts, cloudAccount.ts `desktopLink`): the screen
 * says the status error's own words, no toast beside it, and Try again asks for the computer once more.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SandboxStatus } from '@appubot/protocol';

(globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '', hash: '', pathname: '/' } };
(globalThis as { location?: unknown }).location ??= { search: '', hash: '', pathname: '/' };
(globalThis as { document?: unknown }).document ??= { visibilityState: 'visible', documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const calls: string[] = [];
let status: SandboxStatus = { phase: 'none' };
let refusal = new Error('');
vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  localGateway: () => ({
    call: async (method: string) => {
      calls.push(method);
      if (method === 'cloudAccount.desktopLink') throw refusal;
      // a backend that keeps only one
      if (method === 'cloudAccount.sandboxComputers') return null;
      return status;
    },
  }),
}));

const { useSaid } = await import('../../lib/said');
const { useCloud } = await import('../cloud/cloudAccount');
const { releaseScreen, retryScreen, useScreen, wantScreen } = await import('../cloud/screenSession');
const { useSandbox } = await import('./brainSandbox');

afterEach(() => { releaseScreen('viewer'); });

describe('Open desktop on a computer on demand that can’t start', () => {
  it('says the status error’s own words with no toast; Try again asks for it once more; another failure keeps the general line', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } });
    const words = 'Your files didn’t load. They’re still saved. Try again.';
    status = { phase: 'none', error: { code: 'failed', message: words } };
    refusal = new Error(words);
    wantScreen('viewer', { full: true });
    await vi.waitFor(() => expect(useScreen.getState()).toMatchObject({ phase: 'failed', why: words }));
    expect(useSaid.getState().list).toEqual([]);
    expect(calls).toEqual(['cloudAccount.desktopLink', 'cloudAccount.sandbox', 'cloudAccount.sandboxComputers']);

    // the error is over, and the link fails for a reason of its own
    status = { phase: 'ready' };
    refusal = new Error('The cloud is busy.');
    retryScreen();
    expect(useScreen.getState().phase).toBe('linking');
    await vi.waitFor(() => expect(useScreen.getState().phase).toBe('failed'));
    expect(useScreen.getState().why).not.toBe(words);
    expect(useSaid.getState().list.map((t) => t.body)).toEqual(['The cloud is busy.']);
    expect(calls.filter((c) => c === 'cloudAccount.desktopLink')).toHaveLength(2);
    expect(useSandbox.getState().status?.phase).toBe('ready');
  });

  it('opened again after its screen went, it is started: a tap is asking for it', async () => {
    status = { phase: 'none' };
    refusal = new Error('The cloud is busy.');
    wantScreen('preview', { full: false });
    await vi.waitFor(() => expect(useScreen.getState().phase).toBe('failed'));
    const before = calls.filter((c) => c === 'cloudAccount.desktopLink').length;
    wantScreen('viewer', { full: true });
    expect(useScreen.getState().phase).toBe('linking');
    expect(calls.filter((c) => c === 'cloudAccount.desktopLink')).toHaveLength(before + 1);
    releaseScreen('preview');
  });
});
