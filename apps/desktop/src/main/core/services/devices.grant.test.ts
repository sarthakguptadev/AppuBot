/**
 * Pairing by grant (protocol pairGrant.ts) on a person's own server: `/api/pair` takes `{ grant, device }` beside
 * `{ code, device }`, only there and only inside the channel over the relay; the server checks the grant by itself
 * against what it pinned at its claim, takes each one once (across restarts too), and then gives the device its token
 * as a code pairing does. A server always has an owner device, and one that is full lets the device unused longest go.
 * A Mac and a computer AppuBot hosts refuse a grant as they refuse any body without a code.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PAIRED_DEVICES_MAX, readPairGrant, toBase64Url, type PairResponse } from '@appubot/protocol';
import type { Core } from '../app';
import { claim, coreOf, grantFor, OTHER_SECRET, type Kind } from '../testing/serverCore';
import { silentLogger } from '../util';
import { GRANTS_SEEN_MAX, GrantsSeen } from './grantsSeen';
import type { PairRefusal } from './devices';

const roots: string[] = [];
const cores: Core[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop().catch(() => undefined);
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function newRoot(): string { const r = mkdtempSync(join(tmpdir(), 'appubot-grant-')); roots.push(r); return r; }
function make(kind: Kind, root = newRoot()): Core {
  const core = coreOf(kind, root);
  cores.push(core);
  if (kind === 'server') claim(core);
  return core;
}

const device = (id: string) => ({ id, name: id, platform: 'ios' as const });
/** `/api/pair` as the gateway calls it for a request the relay brought */
const pair = (core: Core, body: unknown, route: Parameters<Core['services']['devices']['pair']>[3] = 'connect') => core.services.devices.pair(body, '203.0.113.9', undefined, route);
const seenFile = (core: Core) => join(core.ctx.paths.dataDir, 'grants-seen.json');
const codeOf = (r: [number, PairResponse | PairRefusal]) => (r[1] as PairRefusal).code;

describe('pairing by grant on a person’s own server', () => {
  it('a good grant pairs the device: the first as the owner, later ones by the role the grant names', async () => {
    const core = make('server');
    const [status, body] = await pair(core, { grant: grantFor(core, 'ada-mac'), device: { ...device('ada-mac'), appVersion: '2026.1203.2' } });
    expect(status).toBe(200);
    const first = body as PairResponse;
    // the first device is the owner, though its grant said full
    expect(first).toMatchObject({ role: 'owner', hostName: 'hetzner-box', serverVersion: '0.0.0-test' });
    expect(first.token).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    // the token is the device's, good on the relay's route, and only its hash is kept
    expect(core.ctx.auth.verify(first.token, 'connect')).toMatchObject({ kind: 'device', role: 'owner', deviceId: first.deviceId });
    const stored = core.ctx.store.devices.get().devices;
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id: first.deviceId, name: 'ada-mac', platform: 'ios', role: 'owner', route: 'connect', lastIp: '203.0.113.9', identity: 'ada-mac', appVersion: '2026.1203.2' });
    expect(JSON.stringify(stored)).not.toContain(first.token);
    expect(stored[0]!.memberId).toBeUndefined();

    const full = (await pair(core, { grant: grantFor(core, 'ada-phone'), device: device('ada-phone') }))[1] as PairResponse;
    expect(full.role).toBe('full');
    const second = (await pair(core, { grant: grantFor(core, 'ada-ipad', { role: 'owner' }), device: device('ada-ipad') }))[1] as PairResponse;
    expect(second.role).toBe('owner');
    expect(core.services.devices.list().map((d) => d.role)).toEqual(['owner', 'full', 'owner']);
  });

  it('refuses a grant for every reason it can be wrong, pairing nothing', async () => {
    const core = make('server');
    const now = Date.now();
    const good = grantFor(core, 'phone');
    const [head, payload, sig] = good.split('.') as [string, string, string];
    const cases: [string, string][] = [
      ['malformed', 'g1.abc'],
      ['malformed', `g2.${payload}.${sig}`],
      // the payload changed under its signature
      ['signature', `${head}.${toBase64Url(new TextEncoder().encode(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()) as object, o: 'owner' })))}.${sig}`],
      // signed by a key the server never pinned
      ['signature', grantFor(core, 'phone', { secret: OTHER_SECRET })],
      ['computer', grantFor(core, 'phone', { computer: 'cmp_other' })],
      ['owner', grantFor(core, 'phone', { owner: 'acc_mallory' })],
      ['room', grantFor(core, 'phone', { room: 'b'.repeat(26) })],
      // a grant for another device, sent with this one's id
      ['device', grantFor(core, 'tablet')],
      ['not_yet_valid', grantFor(core, 'phone', { issuedAt: now + 10 * 60_000 })],
      ['expired', grantFor(core, 'phone', { issuedAt: now - 10 * 60_000 })],
    ];
    for (const [why, grant] of cases) {
      const r = await pair(core, { grant, device: device('phone') });
      expect([why, r[0], codeOf(r)]).toEqual([why, 403, `grant_${why}`]);
      expect((r[1] as PairRefusal).error).toBe('Invalid pairing request');
    }
    // a body that is neither a code nor a grant, and a grant too long to be one
    expect(await pair(core, { device: device('phone') })).toEqual([400, { error: 'Invalid pairing request' }]);
    expect(await pair(core, { grant: 'g1.' + 'a'.repeat(1100), device: device('phone') })).toEqual([400, { error: 'Invalid pairing request' }]);
    expect(await pair(core, { grant: good })).toEqual([400, { error: 'Invalid pairing request' }]);
    expect(core.services.devices.list()).toEqual([]);
    // none of those spent the good grant
    expect((await pair(core, { grant: good, device: device('phone') }))[0]).toBe(200);
  });

  it('takes a grant only inside the channel over the relay, and only once the server is claimed', async () => {
    const core = make('server');
    const grant = grantFor(core, 'phone');
    for (const route of ['local', 'lan', 'tailscale', 'cloud', undefined] as const) {
      const r = await core.services.devices.pair({ grant, device: device('phone') }, '203.0.113.9', undefined, route);
      expect([route, r[0], codeOf(r)]).toEqual([route, 403, 'grant_route']);
    }
    // its claim gone (or not there yet): no keys to hold a grant against
    const claimed = core.ctx.deps.cloud!.server!;
    delete core.ctx.deps.cloud!.server;
    expect(codeOf(await pair(core, { grant, device: device('phone') }))).toBe('grant_unclaimed');
    core.ctx.deps.cloud!.server = { ...claimed, grantKeys: [] };
    expect(codeOf(await pair(core, { grant, device: device('phone') }))).toBe('grant_unclaimed');
    // claimed with a room that is not the one its own key holds on the relay: refused, whatever the grant says
    core.ctx.deps.cloud!.server = { ...claimed, room: 'c'.repeat(26) };
    expect(codeOf(await pair(core, { grant: grantFor(core, 'phone'), device: device('phone') }))).toBe('grant_room');
    // a pinned key that is no key is passed over
    core.ctx.deps.cloud!.server = { ...claimed, grantKeys: ['nope', ...claimed.grantKeys] };
    expect(core.services.devices.list()).toEqual([]);
    expect((await pair(core, { grant, device: device('phone') }))[0]).toBe(200);
  });

  it('takes a grant once: a replay is refused, after a restart too, and what ran out is forgotten', async () => {
    const root = newRoot();
    const core = make('server', root);
    const grant = grantFor(core, 'phone');
    const first = (await pair(core, { grant, device: device('phone') }))[1] as PairResponse;
    expect(first.token).toBeTruthy();
    // the same grant again: refused, and the device it paired keeps its token
    const again = await pair(core, { grant, device: device('phone') });
    expect([again[0], codeOf(again)]).toEqual([403, 'grant_used']);
    expect(core.ctx.auth.verify(first.token, 'connect')).toMatchObject({ kind: 'device', deviceId: first.deviceId });
    // kept beside devices.json, private, by nonce and expiry
    const file = seenFile(core);
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
    const claims = readPairGrant(grant)!;
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ seen: [{ n: claims.nonce, e: claims.expiresAt }] });
    expect(readFileSync(file, 'utf8')).not.toContain(grant);

    // the server restarts: the grant is still inside its five minutes, and still refused
    await core.stop();
    const back = make('server', root);
    expect(back.ctx.deps.cloud!.server!.room).toBe(claims.room);
    const replay = await pair(back, { grant, device: device('phone') });
    expect([replay[0], codeOf(replay)]).toEqual([403, 'grant_used']);
    expect(back.services.devices.list()).toHaveLength(1);

    // a grant that has run out leaves the file when the next one is taken
    vi.useFakeTimers({ now: claims.expiresAt + 1000, toFake: ['Date'] });
    try {
      const late = await pair(back, { grant, device: device('phone') });
      expect(codeOf(late)).toBe('grant_expired');
      const next = grantFor(back, 'tablet');
      expect((await pair(back, { grant: next, device: device('tablet') }))[0]).toBe(200);
      expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ seen: [{ n: readPairGrant(next)!.nonce, e: readPairGrant(next)!.expiresAt }] });
    } finally { vi.useRealTimers(); }
  });

  it('a grant that cannot be remembered is refused', async () => {
    const core = make('server');
    // the file's place is taken by a folder: nothing can be written there
    mkdirSync(seenFile(core), { recursive: true });
    const r = await pair(core, { grant: grantFor(core, 'phone'), device: device('phone') });
    expect([r[0], codeOf(r)]).toEqual([403, 'grant_used']);
    expect(core.services.devices.list()).toEqual([]);
  });

  it('a phone the version policy stopped is told so before its grant is spent', async () => {
    const core = make('server');
    const grant = grantFor(core, 'phone');
    const stopped = vi.spyOn(core.services.appUpdate, 'phoneStopped').mockReturnValue('Update AppuBot on this phone.');
    expect(await pair(core, { grant, device: device('phone') })).toEqual([409, { error: 'Update AppuBot on this phone.' }]);
    stopped.mockRestore();
    expect((await pair(core, { grant, device: device('phone') }))[0]).toBe(200);
  });

  it('a full server lets the device unused longest go; one that is connected stays, and a device pairs again in its own place', async () => {
    const core = make('server');
    const paired: Record<string, PairResponse> = {};
    for (const id of ['mac', 'phone', 'tablet']) paired[id] = (await pair(core, { grant: grantFor(core, id), device: device(id) }))[1] as PairResponse;
    expect(core.services.devices.list()).toHaveLength(PAIRED_DEVICES_MAX);
    // the Mac was seen longest ago but is connected now; of the other two the phone was seen before the tablet
    const seen: Record<string, number> = { mac: 1000, phone: 2000, tablet: 3000 };
    core.ctx.store.devices.update((f) => ({ ...f, devices: f.devices.map((d) => ({ ...d, lastSeenAt: seen[d.name]! })) }));
    core.services.devices.setOnline(paired.mac!.deviceId, true);
    core.ctx.store.devices.update((f) => ({ ...f, devices: f.devices.map((d) => (d.name === 'mac' ? { ...d, lastSeenAt: 1000 } : d)) }));

    // the same device again: its own place, nobody else goes, its old token is dead
    const tabletAgain = (await pair(core, { grant: grantFor(core, 'tablet'), device: device('tablet') }))[1] as PairResponse;
    expect(core.services.devices.list().map((d) => d.name).sort()).toEqual(['mac', 'phone', 'tablet']);
    expect(core.ctx.auth.verify(paired.tablet!.token, 'connect').kind).toBe('revoked');
    expect(core.ctx.auth.verify(tabletAgain.token, 'connect').kind).toBe('device');
    core.ctx.store.devices.update((f) => ({ ...f, devices: f.devices.map((d) => (d.name === 'tablet' ? { ...d, lastSeenAt: 3000 } : d)) }));

    // a fourth: paired, and the phone (unused longest of those not connected) gave its place
    const gone: string[] = [];
    core.ctx.bus.on((e) => { if (e.event === 'device.deleted') gone.push((e.payload as { id: string }).id); });
    const [status, body] = await pair(core, { grant: grantFor(core, 'watch'), device: device('watch') });
    expect(status).toBe(200);
    expect((body as PairResponse).role).toBe('full');
    expect(core.services.devices.list().map((d) => d.name).sort()).toEqual(['mac', 'tablet', 'watch']);
    expect(gone).toEqual([paired.phone!.deviceId]);
    expect(core.ctx.auth.verify(paired.phone!.token, 'connect').kind).toBe('revoked');
    expect(core.ctx.auth.verify(paired.mac!.token, 'connect')).toMatchObject({ kind: 'device', role: 'owner' });
  });

  it('never leaves a server without an owner device: the next to pair after the owner’s went is the owner', async () => {
    const core = make('server');
    const mac = (await pair(core, { grant: grantFor(core, 'mac'), device: device('mac') }))[1] as PairResponse;
    await pair(core, { grant: grantFor(core, 'phone'), device: device('phone') });
    expect(core.services.devices.list().map((d) => d.role)).toEqual(['owner', 'full']);
    core.services.devices.revoke(mac.deviceId);
    const tablet = (await pair(core, { grant: grantFor(core, 'tablet'), device: device('tablet') }))[1] as PairResponse;
    expect(tablet.role).toBe('owner');
    // the owner's own device pairing again in its place stays the owner
    const again = (await pair(core, { grant: grantFor(core, 'tablet'), device: device('tablet') }))[1] as PairResponse;
    expect(again.role).toBe('owner');
  });

  it('hands out no pairing code: a code in the body pairs nothing', async () => {
    const core = make('server');
    await expect(core.services.devices.startPairing()).rejects.toMatchObject({ code: 'unsupported' });
    const r = await pair(core, { code: '123456', device: device('phone') });
    expect(r[0]).toBe(403);
    expect(codeOf(r)).toBeUndefined();
    expect(core.services.devices.list()).toEqual([]);
  });
});

describe('a grant anywhere else', () => {
  it.each(['mac', 'hosted'] as const)('%s: refused as any body without a code, before anything is read or kept', async (kind) => {
    const core = make(kind);
    // even with a server's claim in its wiring and a grant that would be good there
    const server = make('server');
    const grant = grantFor(server, 'phone');
    if (kind === 'hosted') core.ctx.deps.cloud!.server = server.ctx.deps.cloud!.server!;
    const noCode = await pair(core, { device: device('phone') });
    expect(noCode).toEqual([400, { error: 'Invalid pairing request' }]);
    for (const route of ['connect', 'cloud', 'local', 'lan'] as const) expect(await pair(core, { grant, device: device('phone') }, route)).toEqual(noCode);
    expect(core.services.devices.list()).toEqual([]);
    expect(existsSync(seenFile(core))).toBe(false);
  });

  it.each(['mac', 'hosted'] as const)('%s: a code pairs as it always did, a grant beside it ignored', async (kind) => {
    const core = make(kind);
    const info = await core.services.devices.startPairing(300);
    expect(await pair(core, { code: '000000' === info.code ? '111111' : '000000', device: device('phone') }, 'lan')).toEqual([403, { error: 'Wrong pairing code.' }]);
    const [status, body] = await pair(core, { code: info.code, grant: 'g1.a.b', device: device('phone') }, 'lan');
    expect(status).toBe(200);
    expect(Object.keys(body).sort()).toEqual(['deviceId', 'hostName', 'role', 'serverVersion', 'token']);
    expect(body).toMatchObject({ role: 'full', hostName: kind === 'mac' ? 'test-mac' : 'AppuBot Cloud' });
    expect(core.services.devices.list()).toHaveLength(1);
    expect(core.services.devices.pairingInfo()).toBeNull();
    expect(existsSync(seenFile(core))).toBe(false);
  });
});

describe('the list of grants taken', () => {
  const file = () => join(newRoot(), 'system', 'grants-seen.json');

  it('takes a nonce once until its grant runs out, then forgets it', () => {
    const path = file();
    const seen = new GrantsSeen(path, silentLogger);
    expect(existsSync(path)).toBe(false);
    expect(seen.take('a', 5000, 1000)).toBe(true);
    expect(seen.take('a', 5000, 1000)).toBe(false);
    expect(seen.take('b', 9000, 2000)).toBe(true);
    // read again by another instance (a restart)
    expect(new GrantsSeen(path, silentLogger).take('a', 5000, 4999)).toBe(false);
    // past a's expiry it is pruned: only b is kept, and the new one
    const later = new GrantsSeen(path, silentLogger);
    expect(later.take('c', 9000, 5000)).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ seen: [{ n: 'b', e: 9000 }, { n: 'c', e: 9000 }] });
  });

  it('reads a damaged file as empty and refuses past its limit', () => {
    const damaged = file();
    mkdirSync(join(damaged, '..'), { recursive: true });
    writeFileSync(damaged, '{ not json');
    expect(new GrantsSeen(damaged, silentLogger).take('a', 5000, 1000)).toBe(true);

    const full = file();
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, JSON.stringify({ seen: Array.from({ length: GRANTS_SEEN_MAX }, (_, i) => ({ n: `n${i}`, e: 9000 })) }));
    const seen = new GrantsSeen(full, silentLogger);
    expect(seen.take('one-more', 9000, 1000)).toBe(false);
    // once those run out there is room again
    expect(seen.take('one-more', 20_000, 9000)).toBe(true);
  });
});
