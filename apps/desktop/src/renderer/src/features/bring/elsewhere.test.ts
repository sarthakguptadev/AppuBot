// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let away: { state: string }[] | Error = [];
let saved: unknown[] | null | Error = [];
const asked: string[] = [];
const answer = <T>(v: T | Error): Promise<T> => (v instanceof Error ? Promise.reject(v) : Promise.resolve(v));
vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: false }));
vi.mock('../../lib/gateway', async (real) => ({ ...(await real<object>()), localGateway: () => ({ call: (m: string) => { asked.push(m); return answer(away); } }) }));
vi.mock('./back', async (real) => ({ ...(await real<object>()), cloudNow: () => answer(saved).then((items) => (items ? { call: async (m: string) => { asked.push(m); return { items, encrypted: true }; } } : null)) }));
const { useBotsInCloud, useKeysInCloud, useKeysStay } = await import('./elsewhere');
const { GatewayError } = await import('../../lib/gateway');
const { useCloud } = await import('../cloud/cloudAccount');
const { setBroughtBack } = await import('../cloud/oneList');

let root: Root | undefined;
async function shown<T>(hook: () => T): Promise<{ first: T; last: T }> {
  const seen: T[] = [];
  const Probe = () => { seen.push(hook()); return null; };
  root = createRoot(document.createElement('div'));
  await act(async () => { root!.render(createElement(Probe)); await vi.dynamicImportSettled(); });
  return { first: seen[0]!, last: seen.at(-1)! };
}
const signedIn = (id: string) => useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true, account: { id } } as never });
const signedOut = () => useCloud.setState({ view: { signedIn: false, paired: false } as never });

beforeEach(async () => { away = []; saved = []; localStorage.clear(); setBroughtBack(''); signedIn('acc'); await shown(() => useKeysStay(true)); await act(async () => root!.unmount()); asked.length = 0; });
afterEach(async () => { await act(async () => root?.unmount()); });

describe('no bot here', () => {
  it('signed out, with some brought to the cloud: that is where they are, and nothing else is said before', async () => {
    signedOut();
    away = [{ state: 'away' }];
    expect(await shown(() => useBotsInCloud(true))).toEqual({ first: undefined, last: true });
  });
  it('with none brought, or one only half on its way, or a computer that can’t say: the first bot is still to be made', async () => {
    signedOut();
    for (const l of [[], [{ state: 'moving' }], new Error('unknown_method')]) {
      away = l;
      expect((await shown(() => useBotsInCloud(true))).last).toBe(false);
      await act(async () => root!.unmount());
    }
  });
  it('asked while log out is still connecting to this computer: asked again, and never that there are none', async () => {
    signedOut();
    away = new GatewayError('not_connected', 'Not connected to AppuBot');
    const seen: unknown[] = [];
    const Probe = () => { seen.push(useBotsInCloud(true)); return null; };
    root = createRoot(document.createElement('div'));
    await act(async () => { root!.render(createElement(Probe)); });
    expect(seen.at(-1)).toBeUndefined();
    away = [{ state: 'away' }];
    await act(async () => { await vi.waitFor(() => expect(asked.length).toBeGreaterThan(1)); });
    expect(seen.at(-1)).toBe(true);
    expect(seen).not.toContain(false);
  });
  it('signed in, or with bots on the list, nothing is asked', async () => {
    away = [{ state: 'away' }];
    expect((await shown(() => useBotsInCloud(true))).last).toBe(false);
    await act(async () => root!.unmount());
    signedOut();
    expect((await shown(() => useBotsInCloud(false))).last).toBe(false);
    expect(asked).toEqual([]);
  });
});

describe('passwords and keys saved in the cloud', () => {
  it('Bring back says they stay, only when something is saved', async () => {
    expect((await shown(() => useKeysStay(true))).last).toBe(false);
    await act(async () => root!.unmount());
    saved = [{ id: 'k' }];
    expect((await shown(() => useKeysStay(true))).last).toBe(true);
  });
  it('the Vault here says where they are once the bots are back, and not before', async () => {
    saved = [{ id: 'k' }];
    expect((await shown(useKeysInCloud)).last).toBe(false);
    await act(async () => root!.unmount());
    setBroughtBack('acc');
    expect((await shown(useKeysInCloud)).last).toBe(true);
  });
  it('a cloud that has stopped or can’t be reached changes nothing, signed out either; another account is not told', async () => {
    saved = [{ id: 'k' }];
    setBroughtBack('acc');
    await shown(useKeysInCloud);
    for (const s of [null, new Error('offline')]) {
      await act(async () => root!.unmount());
      saved = s;
      expect((await shown(useKeysInCloud)).last).toBe(true);
    }
    await act(async () => root!.unmount());
    signedOut();
    expect((await shown(useKeysInCloud)).last).toBe(true);
    await act(async () => root!.unmount());
    signedIn('other');
    expect((await shown(useKeysInCloud)).last).toBe(false);
  });
  it('removed there, it is no longer said', async () => {
    saved = [{ id: 'k' }];
    setBroughtBack('acc');
    await shown(useKeysInCloud);
    await act(async () => root!.unmount());
    saved = [];
    expect((await shown(useKeysInCloud)).last).toBe(false);
  });
});
