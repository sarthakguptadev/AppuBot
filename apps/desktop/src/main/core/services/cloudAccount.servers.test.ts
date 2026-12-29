/**
 * The person's own servers on the Mac's AppuBot Cloud account, against stand-ins for both ends: a backend that lists
 * a server (or none, as it does while servers are switched off), answers the claim routes and signs pairing grants
 * with a test key, and a server: a core of its own holding its room on an in-process relay, whose `/api/pair` checks
 * a grant with `verifyPairGrant` against that key and then issues a device token as any pairing does. Pinned: with
 * no `servers` in the account read nothing about a server is asked of anyone; with them, this Mac pairs with a server
 * through the relay by a grant, keeps the token under `servers[<id>]` beside what was saved before, reaches the
 * server with it, and forgets it when the server is removed. The server is on a relay the backend names, not on the
 * one this Mac uses itself.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WS from 'ws';
import { relayFetch, relaySession } from '@appubot/client';
import { fromBase64Url, makePairGrant, pairGrantPublicKey, roomIdForPublicKey, verifyPairGrant, type CloudWorkspace } from '@appubot/protocol';
import { extraComputers, ownServers, workingClouds } from '@appubot/chat-core';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { buildHandlers } from '../handlers';
import { FakeRelay } from '../testing/fakeRelay';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { CloudFakeBackend } from './cloudFake';

const OWNER = { role: 'owner' as const, deviceId: 'desktop' };
/** the backend's grant key (a test seed), and one the server never pinned */
const GRANT_SECRET = new Uint8Array(32).fill(7);
const OTHER_SECRET = new Uint8Array(32).fill(9);
const SERVER_ID = 'srv_hetzner';

let mac: Core;
let server: Core;
let relay: FakeRelay;
let root: string;
let fake: CloudFakeBackend;
let room = '';

/** what the stand-in backend holds: whether servers are on, the list, the places, and how the next grant is signed */
const st: { on: boolean; list: CloudWorkspace[]; slots: number; claim: 'waiting' | 'found' | 'done' | 'expired'; secret: Uint8Array } = { on: false, list: [], slots: 2, claim: 'waiting', secret: GRANT_SECRET };
/** every request about `/v1/servers` (and a server's `/v1/computers/:id`), newest last */
const asked: { method: string; path: string; body?: unknown }[] = [];
/** what the server's `/api/pair` was sent */
const pairBodies: unknown[] = [];
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refuse = (status: number, code: string, message: string): Response => json(status, { error: { code, message } });

const serverEntry = (o: { online?: boolean; status?: 'active' | 'on_hold' } = {}): CloudWorkspace => ({
  id: SERVER_ID, name: 'Hetzner box', kind: 'server', status: o.status ?? 'active',
  computer: { state: o.status === 'on_hold' ? 'on-hold' : o.online === false ? 'stopped' : 'running', noticeSeq: 0 },
  server: { hostName: 'hetzner-box', specs: { cpu: 4, memoryMb: 8192, diskGb: 80, os: 'Debian 12' }, online: o.online ?? true, version: '2026.1205.1' },
});

const backend: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = (init?.method ?? 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/v1/, '');
  if (path === '/overview' && method === 'GET') {
    const r = await fake.fetch(input, init);
    if (!r.ok || !st.on) return r;
    const o = await r.json() as Record<string, unknown>;
    return json(200, { ...o, computers: st.list, servers: { slots: st.slots, used: st.list.length } });
  }
  const isServerPath = path.startsWith('/servers') || path.startsWith(`/computers/${SERVER_ID}`);
  if (!isServerPath) return fake.fetch(input, init);
  const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
  asked.push({ method, path, ...(body !== undefined ? { body } : {}) });
  // while servers are off every route under /v1/servers is a plain 404
  if (!st.on) return refuse(404, 'not_found', 'No such route.');
  if (path === '/servers/claims' && method === 'POST') {
    if (st.list.length >= st.slots) return refuse(409, 'plan_limit', 'No place left.');
    return json(200, { id: 'clm_1', code: 'K7QM-9TDW-X2PH', expiresAt: Date.now() + 600_000, command: 'curl -fsSL https://account.appubot.com/server | sh -s -- K7QM-9TDW-X2PH' });
  }
  if (path === '/servers/claims/clm_1' && method === 'GET') {
    return json(200, { state: st.claim, ...(st.claim === 'found' ? { server: { id: SERVER_ID, hostName: 'hetzner-box', specs: { cpu: 4, memoryMb: 8192, diskGb: 80, os: 'Debian 12' }, check: '4821' } } : {}) });
  }
  if (path === '/servers/claims/clm_1/confirm' && method === 'POST') {
    st.list = [{ ...serverEntry(), name: (body as { name: string }).name }];
    st.claim = 'done';
    return json(200, st.list[0]);
  }
  if (path === '/servers/claims/clm_1/cancel' && method === 'POST') return json(200, { ok: true });
  const m = /^\/servers\/([^/]+)\/(grant|remove)$/.exec(path);
  if (m && method === 'POST') {
    const mine = st.list.find((c) => c.id === m[1]);
    if (!mine) return refuse(404, 'not_found', 'Not found.');
    if (m[2] === 'remove') { st.list = st.list.filter((c) => c.id !== mine.id); return json(200, { ok: true }); }
    if (mine.status === 'on_hold') return refuse(409, 'on_hold', 'Paused.');
    const b = body as { identity: string; role?: 'owner' | 'full' };
    const grant = makePairGrant(st.secret, { computer: mine.id, owner: 'acc_fake', room, device: b.identity, role: b.role ?? 'full', issuedAt: Date.now() });
    return json(200, { grant, room, relay: relay.url, key: server.services.connect.key(), hostName: 'hetzner-box', role: b.role ?? 'full', expiresAt: Date.now() + 300_000 });
  }
  const n = /^\/computers\/([^/]+)\/notices$/.exec(path);
  if (n) return json(200, { seq: 0, items: [] });
  return refuse(409, 'conflict', 'A server has no such route.');
};

const base = (dir: string, extra: Partial<CoreDeps>): CoreDeps => ({
  paths: { dataDir: join(dir, 'data'), botsRoot: join(dir, 'bots'), filesDir: join(dir, 'data', 'files'), logsDir: join(dir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
  version: '0.0.0-test', hostName: 'Sarthak’s Mac', log: silentLogger, validate: true, port: 0, quiet: true,
  computerBackends: () => [], helperTransport: () => null,
  ...extra,
});
type Saved = { token: string; cloud?: unknown; computers?: unknown; servers?: Record<string, { server?: Record<string, unknown>; noticeSeq?: number }> };
const saved = (): Saved => JSON.parse(readFileSync(join(root, 'mac', 'data', 'cloud-account.json'), 'utf8'));

const until = async (test: () => boolean, ms = 15_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); }
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-cloud-servers-'));
  relay = new FakeRelay();
  await relay.listening;
  // the stand-in server: a core holding its own room on the relay, whose /api/pair also takes a grant, checked with
  // the protocol's own verifyPairGrant against the backend's test key (the server-side rules are C1a's; this checks
  // only what this Mac sends and keeps)
  server = createCore(base(join(root, 'server'), { hostName: 'hetzner-box', connect: { relayUrl: relay.url, spreadMs: 0 } }));
  await server.start();
  room = roomIdForPublicKey(server.services.connect.identity().edPublic);
  const devices = server.services.devices;
  const codePair = devices.pair.bind(devices);
  const keys = [pairGrantPublicKey(GRANT_SECRET)];
  devices.pair = (async (body: unknown, ip: string, ts?: string, route?: Parameters<typeof codePair>[3], source?: string) => {
    pairBodies.push(body);
    const b = body as { grant?: unknown; device?: { id?: unknown } } | null;
    if (typeof b?.grant !== 'string') return codePair(body, ip, ts, route, source);
    if (route !== 'connect') return [403, { error: 'Invalid pairing request', code: 'grant_route' }];
    const check = verifyPairGrant(b.grant, keys, { computer: SERVER_ID, owner: 'acc_fake', room, device: String(b.device?.id ?? ''), now: Date.now() });
    if (!check.ok) return [403, { error: 'Invalid pairing request', code: `grant_${check.reason}` }];
    const info = await devices.startPairing(60, { role: 'full' });
    return codePair({ code: info.code, device: b.device }, ip, ts, route, source);
  }) as typeof devices.pair;
  // its room is up while it waits for its first device
  await devices.startPairing(600, { role: 'full' });
  await until(() => relay.hosts.has(room));
  fake = new CloudFakeBackend({ state: 'running', pairing: async () => { throw new Error('no cloud computer here'); }, publicUrl: () => 'http://127.0.0.1:1' });
  mac = createCore(base(join(root, 'mac'), { cloudBackendUrl: 'https://cloud.test/', cloudFetch: backend, connect: { relayUrl: 'ws://127.0.0.1:9', spreadMs: 0 }, windowHidden: () => true }));
  await mac.start();
  const acc = mac.services.cloudAccount;
  const { state } = await acc.startSignIn();
  await acc.finishSignIn({ code: 'the-code', state });
}, 30_000);

afterAll(async () => {
  await mac?.stop();
  await server?.stop();
  fake?.close();
  await relay?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('the person’s own servers on the cloud account', () => {
  it('no servers in the account read: none in the view, every server call refused, and no /v1/servers request leaves the Mac', async () => {
    const acc = mac.services.cloudAccount;
    const v = await acc.refresh();
    const plain = JSON.parse(JSON.stringify(v)) as Record<string, unknown>;
    expect('servers' in plain).toBe(false);
    expect(ownServers(v)).toEqual([]);
    const h = buildHandlers(mac.ctx);
    const calls: (() => unknown)[] = [
      () => h['cloudAccount.serverClaim']({}, OWNER),
      () => h['cloudAccount.serverClaimStatus']({ id: 'clm_1' }, OWNER),
      () => h['cloudAccount.serverClaimConfirm']({ id: 'clm_1', name: 'Mine' }, OWNER),
      () => h['cloudAccount.serverClaimCancel']({ id: 'clm_1' }, OWNER),
      () => h['cloudAccount.serverRemove']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.serverConnection']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.pair']({ computer: SERVER_ID }, OWNER),
    ];
    for (const call of calls) await expect((async () => call())()).rejects.toMatchObject({ code: 'not_found' });
    await acc.poll();
    expect(asked).toEqual([]);
    expect(saved().servers).toBeUndefined();
  });

  it('a claim: the code, its states, Not mine, and Open: the server joins the account', async () => {
    st.on = true;
    const acc = mac.services.cloudAccount;
    const h = buildHandlers(mac.ctx);
    const v = await acc.refresh();
    expect(v.servers).toEqual({ slots: 2, used: 0 });
    const claim = await h['cloudAccount.serverClaim']({}, OWNER);
    expect(claim.command).toContain(claim.code);
    expect(await h['cloudAccount.serverClaimStatus']({ id: claim.id }, OWNER)).toEqual({ state: 'waiting' });
    st.claim = 'found';
    expect(await h['cloudAccount.serverClaimStatus']({ id: claim.id }, OWNER)).toMatchObject({ state: 'found', server: { hostName: 'hetzner-box', check: '4821' } });
    expect(await h['cloudAccount.serverClaimCancel']({ id: claim.id }, OWNER)).toEqual({ ok: true });
    const w = await h['cloudAccount.serverClaimConfirm']({ id: claim.id, name: 'Hetzner box' }, OWNER);
    expect(w).toMatchObject({ id: SERVER_ID, kind: 'server', name: 'Hetzner box' });
    const after = await acc.refresh();
    expect(ownServers(after).map((c) => [c.id, c.paired])).toEqual([[SERVER_ID, false]]);
    // a server is neither one more cloud computer nor a place "Only in the cloud" counts
    expect(extraComputers(after)).toEqual([]);
    expect(workingClouds(after)).toEqual([{}]);
    expect(asked.map((a) => `${a.method} ${a.path}`)).toEqual([
      'POST /servers/claims', 'GET /servers/claims/clm_1', 'GET /servers/claims/clm_1', 'POST /servers/claims/clm_1/cancel', 'POST /servers/claims/clm_1/confirm',
    ]);
  });

  it('what a server lacks is refused here, before the backend hears of it; its rename and notices go to its own routes', async () => {
    const h = buildHandlers(mac.ctx);
    asked.length = 0;
    const calls: (() => unknown)[] = [
      () => h['cloudAccount.portal']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.previewPlanChange']({ computer: SERVER_ID, plan: 'pro', interval: 'monthly' }, OWNER),
      () => h['cloudAccount.devices']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.desktopLink']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.start']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.backups']({ computer: SERVER_ID }, OWNER),
      () => h['cloudAccount.repair']({ computer: SERVER_ID, kind: 'update' }, OWNER),
    ];
    for (const call of calls) await expect((async () => call())()).rejects.toMatchObject({ code: 'not_found' });
    expect(await h['cloudAccount.connection']({ computer: SERVER_ID }, OWNER)).toBeNull();
    expect(await h['cloudAccount.serverConnection']({ computer: SERVER_ID }, OWNER)).toBeNull();
    await h['cloudAccount.notices']({ computer: SERVER_ID, after: 0 }, OWNER);
    expect(asked.map((a) => `${a.method} ${a.path}`)).toEqual([`GET /computers/${SERVER_ID}/notices`]);
  });

  it('a server confirmed a moment ago that isn’t on the relay yet is tried again until it is', async () => {
    const h = buildHandlers(mac.ctx);
    const host = relay.hosts.get(room)!;
    relay.hosts.delete(room);
    const back = setTimeout(() => relay.hosts.set(room, host), 1_000);
    try {
      expect((await h['cloudAccount.pair']({ computer: SERVER_ID }, OWNER)).paired).toBe(true);
    } finally { clearTimeout(back); relay.hosts.set(room, host); }
  }, 20_000);

  it('pairs this Mac by a grant through the relay, keeps the token under servers[<id>], and reaches the server with it', async () => {
    const acc = mac.services.cloudAccount;
    const h = buildHandlers(mac.ctx);
    const before = saved();
    const r = await h['cloudAccount.pair']({ computer: SERVER_ID }, OWNER);
    expect(r.paired).toBe(true);
    // what went to the server: the grant and this Mac, nothing else (no code)
    const sent = pairBodies.at(-1) as { grant: string; device: { id: string; platform: string }; code?: string };
    expect(Object.keys(sent).sort()).toEqual(['device', 'grant']);
    expect(sent.device.platform).toBe('desktop');
    // what was saved before is as it was; the pairing sits beside it
    const now = saved();
    expect(server.services.devices.list().map((d) => d.id)).toEqual([now.servers?.[SERVER_ID]?.server?.deviceId]);
    expect(now.token).toBe(before.token);
    expect(now.cloud).toEqual(before.cloud);
    expect(now.computers).toEqual(before.computers);
    expect(now.servers?.[SERVER_ID]?.server).toMatchObject({ computer: SERVER_ID, room, key: server.services.connect.key(), hostName: 'hetzner-box' });
    expect(ownServers(await acc.status()).find((c) => c.id === SERVER_ID)?.paired).toBe(true);
    const c = await h['cloudAccount.serverConnection']({ computer: SERVER_ID }, OWNER);
    expect(c).toMatchObject({ computer: SERVER_ID, room, relay: relay.url, key: server.services.connect.key(), deviceId: r.deviceId });
    // the token is good on the server, through its room
    const session = relaySession({ connectId: c!.room, macKey: fromBase64Url(c!.key)!, WebSocketImpl: WS as never, relayUrl: relay.url, idleMs: 2000 });
    try {
      // a file that isn't there: 404 past the token check for this Mac's token, 401 for anyone else's
      const ok = await relayFetch(session)(`connect://${c!.room}/files/none`, { headers: { authorization: `Bearer ${c!.token}` } });
      expect(ok.status).toBe(404);
      const no = await relayFetch(session)(`connect://${c!.room}/files/none`, { headers: { authorization: 'Bearer nope' } });
      expect(no.status).toBe(401);
    } finally { session.close(); }
  });

  it('a grant the server does not trust pairs nothing, and nothing is kept', async () => {
    const h = buildHandlers(mac.ctx);
    const kept = saved().servers?.[SERVER_ID]?.server;
    st.secret = OTHER_SECRET;
    try {
      await expect(h['cloudAccount.pair']({ computer: SERVER_ID }, OWNER)).rejects.toMatchObject({ code: 'pair_failed' });
    } finally { st.secret = GRANT_SECRET; }
    expect(saved().servers?.[SERVER_ID]?.server).toEqual(kept);
  });

  it('a paused server is refused a grant by the backend: said as the backend said it', async () => {
    const h = buildHandlers(mac.ctx);
    st.list = [serverEntry({ status: 'on_hold' })];
    await mac.services.cloudAccount.refresh();
    await expect(h['cloudAccount.pair']({ computer: SERVER_ID }, OWNER)).rejects.toMatchObject({ code: 'on_hold' });
    st.list = [serverEntry()];
    await mac.services.cloudAccount.refresh();
  });

  it('servers switched off: hidden, refused, and the pairing kept for when they come back', async () => {
    const acc = mac.services.cloudAccount;
    const h = buildHandlers(mac.ctx);
    st.on = false;
    const v = await acc.refresh();
    expect(ownServers(v)).toEqual([]);
    await expect((async () => h['cloudAccount.serverConnection']({ computer: SERVER_ID }, OWNER))()).rejects.toMatchObject({ code: 'not_found' });
    expect(saved().servers?.[SERVER_ID]?.server).toBeTruthy();
    st.on = true;
    await acc.refresh();
    expect(await h['cloudAccount.serverConnection']({ computer: SERVER_ID }, OWNER)).toMatchObject({ room });
  });

  it('Remove: the backend hears it, the server leaves the view at once and this Mac forgets its pairing', async () => {
    const acc = mac.services.cloudAccount;
    const h = buildHandlers(mac.ctx);
    asked.length = 0;
    expect(await h['cloudAccount.serverRemove']({ computer: SERVER_ID }, OWNER)).toEqual({ ok: true });
    expect(asked.map((a) => `${a.method} ${a.path}`)).toContain(`POST /servers/${SERVER_ID}/remove`);
    expect(saved().servers?.[SERVER_ID]).toBeUndefined();
    const v = await acc.refresh();
    expect(ownServers(v)).toEqual([]);
    await expect(h['cloudAccount.pair']({ computer: SERVER_ID }, OWNER)).rejects.toMatchObject({ code: 'not_found' });
  });
});
