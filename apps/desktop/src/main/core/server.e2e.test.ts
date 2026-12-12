/**
 * A person's own server from end to end, with nothing of production: a local relay, a core that runs as a claimed
 * server (no window, loopback only), and the app's own client (`@appubot/client`: the relay session, the end-to-end
 * channel and the gateway client the apps use). The device is handed a grant signed with a test key as the account
 * service would sign one, pins the server's key, opens its room on the relay, pairs with the grant inside the channel
 * and then makes calls as the owner. The server is reachable no other way, a grant works once, and nothing in its
 * settings can cut its devices off.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import WS from 'ws';
import { GatewayClient, relayFetch, relaySession, type RelaySession } from '@appubot/client';
import { fromBase64Url, type PairResponse } from '@appubot/protocol';
import type { Core } from './app';
import { FakeRelay } from './testing/fakeRelay';
import { claim, coreOf, grantFor } from './testing/serverCore';

const roots: string[] = [];
const cores: Core[] = [];
const relays: FakeRelay[] = [];
const sessions: RelaySession[] = [];
const clients: GatewayClient[] = [];
afterAll(async () => {
  for (const c of clients) c.close();
  for (const s of sessions) s.close();
  for (const c of cores) await c.stop().catch(() => undefined);
  for (const r of relays) await r.close();
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

describe('a person’s own server, end to end', () => {
  it('a device pairs with a grant through the relay and works as the owner; nothing else gets in', async () => {
    const relay = new FakeRelay();
    relays.push(relay);
    await relay.listening;
    const root = mkdtempSync(join(tmpdir(), 'appubot-server-e2e-'));
    roots.push(root);
    const core = coreOf('server', root, { connect: { relayUrl: relay.url, spreadMs: 0 }, host: '0.0.0.0' });
    cores.push(core);
    const { room } = claim(core);
    await core.start();
    await until(() => core.services.connect.info().state === 'up');
    expect(relay.hosts.has(room)).toBe(true);
    // nothing of it is on a network
    expect(((core.gateway as unknown as { server: { address(): AddressInfo } }).server.address()).address).toBe('127.0.0.1');

    // what the account service's answer gives the device: the grant, the room, the server's key to pin
    const me = { id: 'ada-macbook', name: 'Ada’s MacBook', platform: 'desktop' as const, appVersion: '2026.1205.1' };
    const grant = grantFor(core, me.id);
    const key = fromBase64Url(core.services.connect.key())!;
    const session = relaySession({ connectId: room, macKey: key, WebSocketImpl: WS as never, relayUrl: relay.url, idleMs: 20_000 });
    sessions.push(session);
    const viaRelay = relayFetch(session);
    const baseUrl = `connect://${room}`;
    const post = async (body: unknown) => {
      const res = await viaRelay(`${baseUrl}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return { status: res.status, json: await res.json() as PairResponse & { error?: string; code?: string } };
    };

    // the channel is up before anything is signed in: the health line answers inside it
    expect((await viaRelay(`${baseUrl}/api/health`)).status).toBe(200);
    // a grant for another device does not pair this one
    expect(await post({ grant: grantFor(core, 'someone-else'), device: me })).toMatchObject({ status: 403, json: { code: 'grant_device' } });
    const paired = await post({ grant, device: me });
    expect(paired.status).toBe(200);
    expect(paired.json).toMatchObject({ role: 'owner', hostName: 'hetzner-box' });
    expect(core.services.devices.list()).toHaveLength(1);
    expect(core.services.devices.list()[0]).toMatchObject({ id: paired.json.deviceId, name: me.name, role: 'owner', route: 'connect' });
    // the same grant a second time, by the same way in: refused
    expect(await post({ grant, device: me })).toMatchObject({ status: 403, json: { code: 'grant_used' } });

    // the app's gateway client over the same channel: hello, then calls as the owner
    const client = new GatewayClient({ baseUrl, token: paired.json.token, device: me, openSocket: (u) => session.openSocket(new URL(u).pathname + new URL(u).search), callTimeoutMs: 5000 });
    clients.push(client);
    client.connect();
    await until(() => client.state === 'connected');
    const info = await client.call('system.info');
    expect(info.hostName).toBe('hetzner-box');
    expect(info.cloud).toEqual({ state: 'ok', host: 'self' });
    expect(info.connect).toMatchObject({ state: 'up', connectId: room });
    await until(() => core.services.devices.list()[0]?.online === true);
    // an owner's call (a device paired as full is refused it), and the two a server refuses everyone
    expect((await client.call('settings.update', { gateway: { ...core.services.settings.get().gateway, bind: 'loopback' } })).gateway.bind).toBe('loopback');
    await expect(client.call('connect.set', { enabled: false })).rejects.toMatchObject({ code: 'unsupported' });
    await expect(client.call('connect.reset')).rejects.toMatchObject({ code: 'unsupported' });
    await expect(client.call('pairing.start', {})).rejects.toMatchObject({ code: 'unsupported' });
    // the settings an owner can change cut nobody off: bind is loopback now and Connect's switch goes off
    await client.call('settings.update', { connect: { enabled: false } });
    await new Promise((r) => setTimeout(r, 150));
    expect(client.state).toBe('connected');
    expect((await client.call('system.ping')).pong).toBe(true);
    expect(core.services.connect.info().state).toBe('up');

    // the same server from this machine without the channel: its token-free door pairs nothing, and its token is a
    // device's on any route, but a grant only counts through the relay
    const local = await fetch(`http://127.0.0.1:${core.gateway.port}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ grant: grantFor(core, 'intruder'), device: { ...me, id: 'intruder' } }) });
    expect([local.status, (await local.json() as { code: string }).code]).toEqual([403, 'grant_route']);
    expect(core.services.devices.list()).toHaveLength(1);
  });
});
