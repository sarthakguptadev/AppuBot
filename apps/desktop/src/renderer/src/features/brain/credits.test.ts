/**
 * The window's Usage Credits (credits.ts): read for a brain account only, kept by the cloud's events, never shown to
 * another account, and kept through a read that fails.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView, Credits } from '@appubot/protocol';

const g = globalThis as { window?: unknown; location?: unknown; document?: unknown };
g.window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '', hash: '', pathname: '/' } };
g.location ??= { search: '', hash: '', pathname: '/' };
g.document ??= { visibilityState: 'visible', documentElement: {}, hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const asked: string[] = [];
let answer: () => Promise<unknown> = async () => null;
vi.mock('../../lib/gateway', async (orig) => ({
  ...(await orig<typeof import('../../lib/gateway')>()),
  localGateway: () => ({ call: (method: string) => { asked.push(method); return answer(); } }),
}));

const { useCloud } = await import('../cloud/cloudAccount');
const { followCredits, loadCredits, useCreditsStore } = await import('./credits');

const pro = (left: number): Credits => ({ left, level: 'ok', month: { left, total: 500, endsAt: 1_800_000_000_000, next: 500 }, bought: 0, restricted: [] });
const signedIn = (id: string, brain = true): void => useCloud.setState({ view: { signedIn: true, paired: false, ...(brain ? { brain: true } : {}), account: { id } } as CloudAccountView });

beforeEach(() => { asked.length = 0; useCreditsStore.setState({ account: null, credits: null, shared: undefined }); });

describe('the window’s Usage Credits', () => {
  it('nothing is asked for an account without the cloud brain', async () => {
    signedIn('a', false);
    await loadCredits();
    expect(asked).toEqual([]);
  });

  it('are read, and a failed read keeps them', async () => {
    signedIn('a');
    answer = async () => pro(312);
    await loadCredits();
    expect(useCreditsStore.getState()).toEqual({ account: 'a', credits: pro(312) });
    answer = async () => { throw new Error('offline'); };
    await loadCredits();
    expect(useCreditsStore.getState().credits).toEqual(pro(312));
  });

  it('an answer that comes after another account signed in is dropped', async () => {
    signedIn('a');
    let done: (c: Credits) => void = () => undefined;
    answer = () => new Promise((r) => { done = r as typeof done; });
    const read = loadCredits();
    signedIn('b');
    done(pro(312));
    await read;
    expect(useCreditsStore.getState().credits).toBeNull();
  });

  it('follow the cloud: read on connect, then as it says', async () => {
    signedIn('a');
    answer = async () => pro(312);
    let say: (event: string, payload: unknown) => void = () => undefined;
    let state: (s: string) => void = () => undefined;
    const off = followCredits({ call: async () => { throw new Error('not over the connection'); }, onAny: (fn) => { say = fn as unknown as typeof say; return () => undefined; }, onState: (fn) => { state = fn as unknown as typeof state; return () => undefined; } });
    state('connected');
    await vi.waitFor(() => expect(useCreditsStore.getState().credits?.left).toBe(312));
    say('credits.updated', pro(300));
    expect(useCreditsStore.getState().credits?.left).toBe(300);
    off();
  });
});

describe('a shared plan’s Usage Credits', () => {
  it('are asked over its own connection, kept apart from the person’s, and gone with it', async () => {
    signedIn('a');
    answer = async () => pro(312);
    await loadCredits();
    asked.length = 0;
    const over: unknown[] = [];
    let say: (event: string, payload: unknown) => void = () => undefined;
    let state: (s: string) => void = () => undefined;
    const call = (async (method: string, params: unknown) => { over.push([method, params]); return pro(40); }) as never;
    const off = followCredits({ call, onAny: (fn) => { say = fn as unknown as typeof say; return () => undefined; }, onState: (fn) => { state = fn as unknown as typeof state; return () => undefined; } }, 'acc_sam');
    state('connected');
    await vi.waitFor(() => expect(useCreditsStore.getState().shared).toEqual({ team: 'acc_sam', credits: pro(40) }));
    say('credits.updated', pro(39));
    expect(useCreditsStore.getState()).toMatchObject({ account: 'a', credits: pro(312), shared: { credits: pro(39) } });
    expect(over).toEqual([['credits.get', {}]]);
    expect(asked).toEqual([]);
    off();
    expect(useCreditsStore.getState()).toMatchObject({ credits: pro(312) });
    expect(useCreditsStore.getState().shared).toBeUndefined();
  });
});
