/**
 * A person's own server in the web app: claimed and removed at the backend, paired by a grant inside the end-to-end
 * channel to its room, its device token kept in this browser alone, and forgotten once it is off the account.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as Record<string, unknown>;
g.location ??= { search: '', hash: '', pathname: '/', origin: 'https://web.test' };
g.window = { addEventListener() {}, removeEventListener() {}, location: g.location };
g.document = { visibilityState: 'visible', documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const kept = vi.hoisted(() => new Map<string, unknown>());
const wire = vi.hoisted(() => ({ asked: [] as { url: string; body: Record<string, unknown> }[], opened: [] as Record<string, unknown>[], status: 200, closed: 0, down: 0 }));
vi.mock('./webNative', async (real) => ({ ...(await real<object>()), kvGet: async (k: string) => kept.get(k), kvSet: async (k: string, v: unknown) => { if (v === undefined) kept.delete(k); else kept.set(k, structuredClone(v)); }, kvKeys: async () => [...kept.keys()] }));
vi.mock('@appubot/client', async (real) => ({
  ...(await real<object>()),
  relaySession: (o: Record<string, unknown>) => { wire.opened.push(o); return { close: () => { wire.closed++; } }; },
  relayFetch: () => async (url: string, init: { body: string }) => {
    if (wire.down) { wire.down--; throw new Error('not on the relay'); }
    wire.asked.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
    return new Response(JSON.stringify(wire.status === 200 ? { token: 'tok_1', deviceId: 'dev_1', hostName: 'box', role: 'owner' } : { error: 'No.' }), { status: wire.status });
  },
}));

const { createWebCore } = await import('./webCore');

const ROOM = 'a'.repeat(26);
const KEY = 'A'.repeat(43);
const server = { id: 'srv_1', name: 'Box', kind: 'server', status: 'active', computer: { state: 'running', noticeSeq: 0 }, server: { hostName: 'box', specs: { cpu: 4, memoryMb: 8192, diskGb: 80, os: '' }, online: true } };

const start = async () => {
  let computers: unknown[] = [server];
  const api = {
    overview: vi.fn(async () => ({ account: { id: 'acc_1' }, teams: [], computer: { state: 'none' }, computers, servers: { slots: 1, used: computers.length } })),
    catalog: async () => ({ plans: [] }),
    serverGrant: vi.fn(async () => ({ grant: 'grant_1', room: ROOM, key: KEY, hostName: 'box', role: 'owner', expiresAt: 1 })),
    serverRemove: vi.fn(async () => { computers = []; return { ok: true as const }; }),
  };
  const core = createWebCore();
  Object.assign(core, { api, wireFor: async () => undefined });
  await core.call('cloudAccount.status', { refresh: true });
  return { core, api, gone: () => { computers = []; } };
};

describe('a server of the person’s own in the web app', () => {
  beforeEach(() => { kept.clear(); wire.asked.length = 0; wire.opened.length = 0; wire.status = 200; wire.closed = 0; });

  it('pairs by a grant inside the channel to its room, and is reached there', async () => {
    const { core, api } = await start();
    expect(await core.call('cloudAccount.serverConnection', { computer: 'srv_1' })).toBeNull();
    await core.call('cloudAccount.pair', { computer: 'srv_1' });
    expect(api.serverGrant).toHaveBeenCalledWith('srv_1', expect.objectContaining({ platform: 'web' }), expect.any(String), 'owner');
    expect(wire.opened[0]).toMatchObject({ connectId: ROOM });
    expect(wire.asked[0]).toMatchObject({ url: `connect://${ROOM}/api/pair`, body: { grant: 'grant_1', device: { platform: 'web' } } });
    expect(wire.closed).toBe(1);
    expect(await core.call('cloudAccount.serverConnection', { computer: 'srv_1' })).toMatchObject({ computer: 'srv_1', room: ROOM, key: KEY, token: 'tok_1', role: 'owner' });
    expect((await core.call('cloudAccount.status', {})).computers?.[0]).toMatchObject({ id: 'srv_1', paired: true });
    // it is no cloud computer: none of theirs is kept or answered for it
    expect(await core.call('cloudAccount.connection', { computer: 'srv_1' })).toBeNull();
  });

  it('dials the relay the account names for it, then and from there on', async () => {
    const { core, api } = await start();
    api.serverGrant.mockResolvedValueOnce({ grant: 'grant_1', room: ROOM, key: KEY, hostName: 'box', role: 'owner', expiresAt: 1, relay: 'wss://relay.test' } as never);
    await core.call('cloudAccount.pair', { computer: 'srv_1' });
    expect(wire.opened[0]).toMatchObject({ relayUrl: 'wss://relay.test' });
    expect(await core.call('cloudAccount.serverConnection', { computer: 'srv_1' })).toMatchObject({ relay: 'wss://relay.test' });
  });

  it('confirmed a moment ago and not on the relay yet, it is tried until it is; any other is not', async () => {
    vi.useFakeTimers();
    try {
      const { core, api } = await start();
      wire.down = 1;
      await expect(core.call('cloudAccount.pair', { computer: 'srv_1' })).rejects.toMatchObject({ code: 'cloud_unreachable' });
      Object.assign(api, { serverClaimConfirm: async () => server });
      await core.call('cloudAccount.serverClaimConfirm', { id: 'clm_1', name: 'Box' });
      wire.down = 3;
      const paired = core.call('cloudAccount.pair', { computer: 'srv_1' });
      await vi.advanceTimersByTimeAsync(7_000);
      expect(await paired).toMatchObject({ paired: true });
      expect(api.serverGrant).toHaveBeenCalledTimes(2);
      wire.down = 1000;
      const never = expect(core.call('cloudAccount.pair', { computer: 'srv_1' })).rejects.toMatchObject({ code: 'cloud_unreachable' });
      await vi.advanceTimersByTimeAsync(80_000);
      await never;
    } finally { wire.down = 0; vi.useRealTimers(); }
  });

  it('a refusal by the server keeps nothing', async () => {
    const { core } = await start();
    wire.status = 403;
    await expect(core.call('cloudAccount.pair', { computer: 'srv_1' })).rejects.toMatchObject({ code: 'pair_failed' });
    expect(await core.call('cloudAccount.serverConnection', { computer: 'srv_1' })).toBeNull();
  });

  it('removed here or on another device, its token leaves this browser', async () => {
    for (const elsewhere of [false, true]) {
      const { core, gone } = await start();
      await core.call('cloudAccount.pair', { computer: 'srv_1' });
      expect(JSON.stringify([...kept.values()])).toContain('tok_1');
      if (elsewhere) { gone(); (core as unknown as { view: { readAt: number } }).view.readAt = 0; await core.call('cloudAccount.status', { refresh: true }); } else await core.call('cloudAccount.serverRemove', { computer: 'srv_1' });
      await vi.waitFor(() => expect(JSON.stringify([...kept.values()])).not.toContain('tok_1'));
      expect(await core.call('cloudAccount.serverConnection', { computer: 'srv_1' })).toBeNull();
    }
  });
});
