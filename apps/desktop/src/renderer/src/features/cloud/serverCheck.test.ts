/**
 * The check before a person's own server comes on screen: it must answer through the relay first, or the person stays
 * where they were and a toast says so with Try again. What it measured is kept for the server's dot.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

(globalThis as { document?: unknown }).document ??= { visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

let paired = true;
vi.mock('../../lib/native', () => ({ native: () => ({ version: 'test' }) }));
vi.mock('../../lib/macName', () => ({ macName: () => 'Test Mac' }));
vi.mock('../../lib/gateway', async (orig) => {
  const real = await orig<typeof import('../../lib/gateway')>();
  return { ...real, localGateway: () => ({ state: 'connected', call: async () => null, close() {}, connect() {} }) };
});
vi.mock('./cloudAccount', async (orig) => {
  const real = await orig<typeof import('./cloudAccount')>();
  return {
    ...real,
    cloudConnection: async () => (paired ? { computer: 'srv_1', room: 'r'.repeat(26), key: 'A'.repeat(43), token: 't', deviceId: 'd', hostName: 'box', role: 'owner', pairedAt: 1 } : null),
    loadCloud: async () => real.useCloud.getState().view,
    pairCloud: async () => { paired = true; return true; },
  };
});

import { resetSaid, useSaid } from '../../lib/said';
import { setState } from '../../lib/store';
import { setCloudClientFactory, switchComputer, useCloudLink } from './cloudClient';
import { useCloud } from './cloudAccount';
import { setServerCheck, useServerChecks } from './serverCheck';
import { filterTo, useComputerFilter } from './computerFilter';
import type { GatewayLike } from '../../lib/gateway';

const SPECS = { cpu: 4, memoryMb: 8192, diskGb: 80, os: 'Ubuntu 24.04' };
const view = (state: 'online' | 'paused' = 'online'): CloudAccountView => ({
  signedIn: true, paired: true, computer: { state: 'running', noticeSeq: 0 },
  computers: [{ id: 'srv_1', name: 'Hetzner box', kind: 'server', status: state === 'paused' ? 'on_hold' : 'active', computer: { state: state === 'paused' ? 'on-hold' : 'running', noticeSeq: 0 }, server: { hostName: 'box', specs: SPECS, online: true }, paired: true }],
  servers: { slots: 2, used: 1 },
} as never);

const fakeClient = (): GatewayLike => {
  const c = { state: 'idle', onAny: () => () => {}, onState: () => () => {}, connect() { c.state = 'connecting'; }, close() { c.state = 'closed'; }, call: async () => ({}) };
  return c as unknown as GatewayLike;
};

let answers: { ok: boolean; ms?: number }[] = [];
const asked = vi.fn();
beforeEach(async () => {
  // each case starts on this Mac
  await switchComputer('local');
  paired = true;
  answers = [];
  asked.mockClear();
  setServerCheck(async (info) => { asked(info.room); return answers.shift() ?? { ok: false }; });
  setCloudClientFactory(() => fakeClient());
  useCloud.setState({ view: view(), supported: true });
  useServerChecks.setState({ checks: {}, busy: null });
  useComputerFilter.setState({ key: null });
  setState({ hydrated: true, conn: 'connected' });
  resetSaid();
});
afterEach(() => { setCloudClientFactory(null); setServerCheck(null); });

describe('the check before a server comes on screen', () => {
  it('leaves the person where they were when the server doesn’t answer, says so once, and Try again checks again', async () => {
    answers = [{ ok: false }, { ok: true, ms: 180 }];
    await switchComputer('cloud', 's:srv_1');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(useCloudLink.getState()).toMatchObject({ computer: 'local', switching: false });
    expect(useServerChecks.getState().checks.srv_1).toMatchObject({ ok: false });
    const toast = useSaid.getState().list.find((x) => x.id === 'server-check-srv_1');
    expect(toast).toMatchObject({ title: 'Hetzner box', body: 'Didn’t answer', level: 'error' });
    expect(toast?.actions?.map((a) => a.label)).toEqual(['Try again']);

    toast!.actions![0]!.onClick();
    await vi.waitFor(() => expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: 's:srv_1' }));
    expect(asked).toHaveBeenCalledTimes(2);
    expect(useSaid.getState().list.some((x) => x.id === 'server-check-srv_1')).toBe(false);
    expect(useServerChecks.getState().checks.srv_1).toMatchObject({ ok: true, ms: 180 });
  });

  it('spins while it checks, then switches as before when the server answers', async () => {
    let answer!: (r: { ok: boolean; ms?: number }) => void;
    setServerCheck(() => new Promise((r) => { answer = r; }));
    const p = switchComputer('cloud', 's:srv_1');
    await vi.waitFor(() => expect(useServerChecks.getState().busy).toBe('srv_1'));
    expect(useCloudLink.getState()).toMatchObject({ computer: 'local', switching: true });
    answer({ ok: true, ms: 90 });
    await p;
    expect(useServerChecks.getState().busy).toBeNull();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: 's:srv_1', switching: false });
  });

  it('puts the filter back when the server picked there doesn’t answer', async () => {
    answers = [{ ok: false }];
    filterTo({ key: 'server:srv_1', kind: 'cloud', team: 's:srv_1', name: 'Hetzner box', short: 'Hetzner box', current: false, warn: false, pending: false, needs: false, server: 'online' });
    expect(useComputerFilter.getState().key).toBe('server:srv_1');
    await vi.waitFor(() => expect(useComputerFilter.getState().key).toBeNull());
    expect(useCloudLink.getState().computer).toBe('local');
  });

  it('asks nothing of a paused server (its notice says why on screen) or one this Mac isn’t paired with yet (pairing goes through the relay itself)', async () => {
    useCloud.setState({ view: view('paused') });
    await switchComputer('cloud', 's:srv_1');
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: 's:srv_1' });
    await switchComputer('local');
    useCloud.setState({ view: view() });
    paired = false;
    await switchComputer('cloud', 's:srv_1');
    expect(asked).not.toHaveBeenCalled();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: 's:srv_1' });
  });
});
