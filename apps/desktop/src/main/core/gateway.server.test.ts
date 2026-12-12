/**
 * The gateway on a person's own server: it listens on loopback alone and admits nobody else, whatever the settings;
 * its devices come through AppuBot Connect's relay (route `connect`), admitted whenever the relay runs; and nothing
 * of a hosted computer's public port applies: no channel socket of its own, no `*.agent37.app` name, no address
 * taken from a forwarded header, no Telegram webhook route, no team member on a connection. Each beside the same
 * thing on a computer AppuBot hosts and on a Mac, which answer as they always did.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocket } from 'ws';
import { CONNECT_PEER_HEADER, SECURE_PEER_HEADER, type Settings } from '@appubot/protocol';
import type { Core } from './app';
import type { CoreDeps } from './context';
import { connectionRole, hostAllowed, peerPolicy } from './gateway';
import { FakeRelay } from './testing/fakeRelay';
import { claim, coreOf, grantFor, type Kind } from './testing/serverCore';

const roots: string[] = [];
const cores: Core[] = [];
const relays: FakeRelay[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop().catch(() => undefined);
  for (const r of relays) await r.close();
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function make(kind: Kind, extra: Partial<CoreDeps> = {}): Core {
  const root = mkdtempSync(join(tmpdir(), 'appubot-server-gw-'));
  roots.push(root);
  const core = coreOf(kind, root, extra);
  cores.push(core);
  return core;
}
async function newRelay(): Promise<FakeRelay> { const r = new FakeRelay(); relays.push(r); await r.listening; return r; }
const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

/** A claimed server whose relay is up. */
async function serverUp(extra: Partial<CoreDeps> = {}): Promise<Core> {
  const relay = await newRelay();
  const core = make('server', { connect: { relayUrl: relay.url, spreadMs: 0 }, ...extra });
  claim(core);
  await core.start();
  await until(() => core.services.connect.info().state === 'up');
  return core;
}

/** A request with its own headers (fetch won't send a Host): the status and the body. */
function send(port: number, method: string, path: string, headers: Record<string, string>, body?: unknown): Promise<{ status: number; json: unknown }> {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port, path, method, headers: { ...(text ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)) } : {}), ...headers } }, (res) => {
      let got = '';
      res.on('data', (d) => { got += String(d); });
      res.on('end', () => { let json: unknown = null; try { json = JSON.parse(got); } catch { /* not JSON */ } resolve({ status: res.statusCode ?? 0, json }); });
    });
    req.on('error', reject);
    req.end(text);
  });
}

/** An upgrade's status: 101 when the socket opened. */
function upgrade(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.on('unexpected-response', (_req, res) => { resolve(res.statusCode ?? 0); ws.terminate(); });
    ws.on('open', () => { resolve(101); ws.close(); });
    ws.on('error', () => undefined);
  });
}

const listeningOn = (core: Core) => ((core.gateway as unknown as { server: { address(): AddressInfo } }).server.address()).address;
const g: Settings['gateway'] = { bind: 'tailscale', allowLan: true, requireTailscalePeer: false, port: 7890 };
const device = (id: string) => ({ id, name: id, platform: 'ios' as const });

describe('who a server admits (peerPolicy, the listen)', () => {
  it('nobody but itself, whatever the settings; a hosted computer and a Mac as before', () => {
    for (const bind of ['tailscale', 'all', 'loopback'] as const) {
      const s = { ...g, bind };
      expect(peerPolicy('127.0.0.1', s, false, true)).toEqual({ ok: true, route: 'local' });
      expect(peerPolicy('::1', s, false, true)).toEqual({ ok: true, route: 'local' });
      for (const ip of ['203.0.113.5', '192.168.1.9', '100.101.12.44', undefined]) expect(peerPolicy(ip, s, false, true)).toMatchObject({ ok: false });
    }
    // hosted: every outside peer is the public port's; a Mac: by its settings
    expect(peerPolicy('203.0.113.5', g, true)).toEqual({ ok: true, route: 'cloud' });
    expect(peerPolicy('192.168.1.9', g)).toEqual({ ok: true, route: 'lan' });
    expect(peerPolicy('100.101.12.44', g)).toEqual({ ok: true, route: 'tailscale' });
    expect(peerPolicy('203.0.113.5', g)).toMatchObject({ ok: false });
  });

  it('listens on loopback alone, even asked for every interface; the others listen as they were asked', async () => {
    const server = make('server', { host: '0.0.0.0' });
    claim(server);
    await server.start();
    expect(listeningOn(server)).toBe('127.0.0.1');
    expect(await server.gateway.checkPeer('192.168.1.9')).toMatchObject({ ok: false });
    expect(await server.gateway.checkPeer('203.0.113.5')).toMatchObject({ ok: false });
    expect(await server.gateway.checkPeer('127.0.0.1')).toEqual({ ok: true, route: 'local', ip: '127.0.0.1' });

    const hosted = make('hosted', { host: '0.0.0.0' });
    await hosted.start();
    expect(listeningOn(hosted)).toBe('0.0.0.0');
    expect(await hosted.gateway.checkPeer('203.0.113.5')).toEqual({ ok: true, route: 'cloud', ip: '203.0.113.5' });
    const mac = make('mac', { host: '0.0.0.0' });
    await mac.start();
    expect(listeningOn(mac)).toBe('0.0.0.0');
  });
});

describe('the channel’s replays (checkPeer)', () => {
  it('the relay’s are a server’s devices: admitted as route connect while the relay runs, whatever the settings', async () => {
    const core = await serverUp();
    core.services.settings.update({ connect: { enabled: false }, gateway: { ...core.services.settings.get().gateway, bind: 'loopback' } });
    expect(await core.gateway.checkPeer('127.0.0.1', { [CONNECT_PEER_HEADER]: '198.51.100.4' })).toEqual({ ok: true, route: 'connect', ip: '198.51.100.4', secure: true });
    expect(await core.gateway.checkPeer('127.0.0.1', { [CONNECT_PEER_HEADER]: 'connect', 'x-appubot-stream': 'abc' })).toEqual({ ok: true, route: 'connect', ip: 'connect', secure: true, stream: 'abc', pairKey: 'connect/abc' });
    // the header counts from loopback only
    expect(await core.gateway.checkPeer('203.0.113.5', { [CONNECT_PEER_HEADER]: '198.51.100.4' })).toMatchObject({ ok: false });
    // the relay not running (stopped, or the server not claimed): nothing comes that way
    await core.services.connect.stop('test');
    expect(await core.gateway.checkPeer('127.0.0.1', { [CONNECT_PEER_HEADER]: '198.51.100.4' })).toEqual({ ok: false, reason: 'AppuBot Connect is off' });
    const unclaimed = make('server');
    await unclaimed.start();
    expect(await unclaimed.gateway.checkPeer('127.0.0.1', { [CONNECT_PEER_HEADER]: '198.51.100.4' })).toEqual({ ok: false, reason: 'AppuBot Connect is off' });
  });

  it('a hosted computer never admits the relay’s header; a Mac only with Connect on', async () => {
    const hosted = make('hosted');
    await hosted.start();
    expect(await hosted.gateway.checkPeer('127.0.0.1', { [CONNECT_PEER_HEADER]: '198.51.100.4' })).toEqual({ ok: false, reason: 'AppuBot Connect is off on AppuBot Cloud' });
    const mac = make('mac');
    await mac.start();
    expect(await mac.gateway.checkPeer('127.0.0.1', { [CONNECT_PEER_HEADER]: '198.51.100.4' })).toEqual({ ok: false, reason: 'AppuBot Connect is off' });
  });

  it('a server has no channel socket of its own, so its header opens nothing; hosted it is the public port’s phone', async () => {
    const server = await serverUp();
    expect(await server.gateway.checkPeer('127.0.0.1', { [SECURE_PEER_HEADER]: '203.0.113.5' })).toMatchObject({ ok: false });
    expect(await server.gateway.checkPeer('127.0.0.1', { [SECURE_PEER_HEADER]: '127.0.0.1' })).toMatchObject({ ok: false });
    expect(await server.gateway.checkPeer('127.0.0.1', { [SECURE_PEER_HEADER]: '100.101.12.44' })).toMatchObject({ ok: false });
    const hosted = make('hosted');
    await hosted.start();
    expect(await hosted.gateway.checkPeer('127.0.0.1', { [SECURE_PEER_HEADER]: '203.0.113.5' })).toEqual({ ok: true, route: 'cloud', ip: '203.0.113.5', secure: true });
    // a Mac judges the phone by its address, as before
    const mac = make('mac');
    await mac.start();
    mac.services.settings.update({ gateway: { ...mac.services.settings.get().gateway, requireTailscalePeer: false } });
    expect(await mac.gateway.checkPeer('127.0.0.1', { [SECURE_PEER_HEADER]: '100.101.12.44' })).toEqual({ ok: true, route: 'tailscale', ip: '100.101.12.44', secure: true });
  });
});

describe('nothing of the public port on a server', () => {
  it('the hosted name is no Host there, and the channel socket is refused (so there is none to sweep)', async () => {
    expect(hostAllowed('ab12cd34ef.agent37.app', true)).toBe(true);
    expect(hostAllowed('ab12cd34ef.agent37.app')).toBe(false);
    const server = await serverUp();
    const hosted = make('hosted');
    await hosted.start();
    const mac = make('mac');
    await mac.start();
    const name = { host: 'ab12cd34ef.agent37.app' };
    expect((await send(server.gateway.port, 'GET', '/api/health', name)).status).toBe(403);
    expect((await send(hosted.gateway.port, 'GET', '/api/health', name)).status).toBe(200);
    expect((await send(mac.gateway.port, 'GET', '/api/health', name)).status).toBe(403);
    expect(await upgrade(`ws://127.0.0.1:${server.gateway.port}/ws`, name)).toBe(403);
    expect((await send(server.gateway.port, 'GET', '/api/health', {})).status).toBe(200);

    // /secure: refused on a server from anywhere, by any name; open on the other two
    expect(await upgrade(`ws://127.0.0.1:${server.gateway.port}/secure`)).toBe(403);
    expect(await upgrade(`ws://127.0.0.1:${server.gateway.port}/secure`, name)).toBe(403);
    expect(await upgrade(`ws://127.0.0.1:${hosted.gateway.port}/secure`)).toBe(101);
    expect(await upgrade(`ws://127.0.0.1:${mac.gateway.port}/secure`)).toBe(101);
    const secure = (c: Core) => (c.gateway as unknown as { secure: Map<unknown, unknown> }).secure.size;
    expect(secure(server)).toBe(0);
    // a settings change sweeps a Mac's channel sockets and a server's none; nothing breaks either way
    server.services.settings.update({ gateway: { ...server.services.settings.get().gateway, bind: 'loopback' } });
    expect((await send(server.gateway.port, 'GET', '/api/health', {})).status).toBe(200);
  });

  it('a forwarded address is never believed there: the relay’s word is the device’s address', async () => {
    const server = await serverUp();
    const forged = { 'cf-connecting-ip': '203.0.113.99', 'x-forwarded-for': '203.0.113.98' };
    const res = await send(server.gateway.port, 'POST', '/api/pair', { [CONNECT_PEER_HEADER]: '198.51.100.4', ...forged }, { grant: grantFor(server, 'phone'), device: device('phone') });
    expect(res.status).toBe(200);
    expect(server.services.devices.list()[0]).toMatchObject({ name: 'phone', route: 'connect', lastIp: '198.51.100.4', role: 'owner' });
    // without the relay's header the same grant comes from this computer itself, which pairs nothing
    const local = await send(server.gateway.port, 'POST', '/api/pair', forged, { grant: grantFor(server, 'tablet'), device: device('tablet') });
    expect([local.status, (local.json as { code: string }).code]).toEqual([403, 'grant_route']);
    expect(server.services.devices.list()).toHaveLength(1);
  });

  it('no Telegram webhook route there', async () => {
    const server = await serverUp();
    const hosted = make('hosted');
    await hosted.start();
    const onServer = vi.spyOn(server.services.channels, 'webhook');
    const onHosted = vi.spyOn(hosted.services.channels, 'webhook');
    expect((await send(server.gateway.port, 'POST', '/telegram/ch_1', {}, {})).status).toBe(404);
    await send(hosted.gateway.port, 'POST', '/telegram/ch_1', {}, {});
    expect([onServer.mock.calls.length, onHosted.mock.calls.length]).toEqual([0, 1]);
  });

  it('a connection carries a team member only on a hosted computer; an owner device is the owner on both', async () => {
    const members: Record<string, string | undefined> = {};
    const roles: Record<string, string> = {};
    for (const kind of ['server', 'hosted', 'mac'] as const) {
      const core = kind === 'server' ? await serverUp() : make(kind);
      if (kind !== 'server') await core.start();
      // an owner device paired for a person, written straight in (only a hosted computer pairs one)
      const { token, hash } = core.ctx.auth.newDeviceToken();
      core.ctx.store.devices.update((f) => ({ ...f, devices: [...f.devices, { id: 'dev_bob', name: 'Bob', platform: 'ios', role: 'owner', pairedAt: 1, online: false, tokenHash: hash, memberId: 'acc_bob', memberEmail: 'bob@acme.test' }] }));
      const ws = new WebSocket(`ws://127.0.0.1:${core.gateway.port}/ws`);
      const hello = await new Promise<{ ok: boolean; role: string }>((resolve, reject) => {
        ws.on('open', () => ws.send(JSON.stringify({ type: 'connect', token, protocolVersion: 1, device: { id: 'bob-phone', name: 'Bob', platform: 'ios', appVersion: '1' } })));
        ws.on('message', (d) => resolve(JSON.parse(String(d)) as { ok: boolean; role: string }));
        ws.on('error', reject);
      });
      expect(hello.ok).toBe(true);
      const conn = [...(core.gateway as unknown as { conns: Set<{ deviceId: string; member?: string; role: string }> }).conns].find((c) => c.deviceId === 'dev_bob')!;
      members[kind] = conn.member;
      roles[kind] = conn.role;
      ws.close();
    }
    expect(members).toEqual({ server: undefined, hosted: 'acc_bob', mac: undefined });
    // a server has no window, as a hosted computer has none: its owner device is its owner; a Mac's owner is its window
    expect(roles).toEqual({ server: 'owner', hosted: 'owner', mac: 'full' });
    expect(connectionRole({ kind: 'device', role: 'owner' }, true)).toBe('owner');
  });
});
