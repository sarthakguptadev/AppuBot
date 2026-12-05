/**
 * Self-hosted computers: a desktop core pairs with a self-hosted server core (the headless entry's `selfHosted` mode)
 * from the link the server prints, over the end-to-end channel, as the server's owner; its token is kept sealed here
 * and only `selfHosted.connection` hands it out; a phone-like `full` device can't reach any of it. The server admits
 * its public names in the Host header and pairs an owner only in that mode.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONNECT_PEER_HEADER, SECURE_PEER_HEADER, buildPairUrl, isSelfHostedTarget, selfHostedIdOf, selfHostedTarget } from '@appubot/protocol';
import { isSelfHostedCacheKey, lostCloudCaches } from '@appubot/chat-core';
import { createCore, type Core } from './app';
import type { CoreDeps } from './context';
import { hostAllowed } from './gateway';
import { checkRole } from './handlers';
import { normalizeBaseUrl, pairCandidates } from './services/selfHosted';
import { FakeRuntime } from './testing/fakeRuntime';
import { TestPhone } from './testing/channelPhone';
import { silentLogger } from './util';

const roots: string[] = [];
const cores: Core[] = [];
const phones: TestPhone[] = [];
afterAll(async () => {
  for (const p of phones) p.close();
  for (const c of cores) await c.stop();
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** a reversible stand-in for the OS keychain */
const box = { encrypt: (s: string) => `sealed:${Buffer.from(s).toString('base64')}`, decrypt: (s: string) => Buffer.from(s.slice(7), 'base64').toString() };

async function makeCore(extra: Partial<CoreDeps> = {}): Promise<Core> {
  const root = mkdtempSync(join(tmpdir(), 'appubot-self-hosted-'));
  roots.push(root);
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    ...extra,
  });
  cores.push(core);
  await core.start();
  return core;
}

/** Plain peers (no channel header) look like they came from the internet; the channel's own replays are checked as they are. */
function onInternet(core: Core, ip = '203.0.113.5'): void {
  const real = core.gateway.checkPeer.bind(core.gateway);
  vi.spyOn(core.gateway, 'checkPeer').mockImplementation((rawIp, headers = {}) =>
    real(headers[SECURE_PEER_HEADER] || headers[CONNECT_PEER_HEADER] ? rawIp : ip, headers));
}

/** A self-hosted server reached from the internet: every peer admitted, the plain ones to the health line and the channel only. */
async function makeServer(): Promise<Core> {
  const server = await makeCore({ selfHosted: true, publicHosts: ['bots.example.com', '203.0.113.9'], hostName: 'VPS' });
  server.ctx.s.settings.update({ gateway: { ...server.ctx.s.settings.get().gateway, bind: 'all' } });
  onInternet(server);
  return server;
}

describe('targets and addresses', () => {
  it('tells a self-hosted target from a team id', () => {
    expect(selfHostedTarget('sh_1')).toBe('self:sh_1');
    expect(isSelfHostedTarget('self:sh_1')).toBe(true);
    expect(isSelfHostedTarget('self:')).toBe(false);
    expect(isSelfHostedTarget('team_1')).toBe(false);
    expect(isSelfHostedTarget(undefined)).toBe(false);
    expect(selfHostedIdOf('self:sh_1')).toBe('sh_1');
    expect(selfHostedIdOf('team_1')).toBeNull();
  });

  it('reads a typed address, and tries the link’s own otherwise', () => {
    expect(normalizeBaseUrl('203.0.113.5:7890')).toBe('http://203.0.113.5:7890');
    expect(normalizeBaseUrl(' https://bots.example.com/whatever ')).toBe('https://bots.example.com');
    expect(normalizeBaseUrl('ftp://x')).toBeNull();
    expect(normalizeBaseUrl('http://user:pw@x')).toBeNull();
    expect(normalizeBaseUrl('')).toBeNull();
    expect(pairCandidates({ hosts: ['203.0.113.9', '100.64.0.2', 'fd7a::1'], port: 7890 })).toEqual(['http://203.0.113.9:7890', 'http://100.64.0.2:7890', 'http://[fd7a::1]:7890']);
    expect(pairCandidates({ hosts: ['203.0.113.9'], port: 7890 }, 'bots.example.com:443')).toEqual(['http://bots.example.com:443']);
  });

  it('never lets an account read drop a self-hosted computer’s copies', () => {
    expect(isSelfHostedCacheKey('team:self:sh_1')).toBe(true);
    expect(isSelfHostedCacheKey('team:self_sh_1')).toBe(true);
    expect(isSelfHostedCacheKey('team:t1')).toBe(false);
    const keys = ['own', 'team:t1', 'team:self:sh_1', 'team:self_sh_2'];
    expect(lostCloudCaches({ signedIn: false, read: false }, keys)).toEqual(['own', 'team:t1']);
    expect(lostCloudCaches({ signedIn: true, read: true, ownState: null, teams: [] }, keys)).toEqual(['own', 'team:t1']);
  });

  it('admits a self-hosted server’s public names in the Host header, and no other name', () => {
    expect(hostAllowed('bots.example.com:7890', false, ['bots.example.com'])).toBe(true);
    expect(hostAllowed('BOTS.example.com.', false, ['bots.example.com'])).toBe(true);
    expect(hostAllowed('evil.example.com', false, ['bots.example.com'])).toBe(false);
    expect(hostAllowed('bots.example.com', false)).toBe(false);
  });

  it('keeps self-hosted computers to this computer’s own window', () => {
    const cx = (role: 'owner' | 'full' | 'limited') => ({ role, kind: role === 'owner' ? 'owner' : 'device' }) as unknown as Parameters<typeof checkRole>[2];
    expect(() => checkRole('selfHosted.connection', { id: 'x' }, cx('full'))).toThrow();
    expect(() => checkRole('selfHosted.add', { link: 'x' }, cx('limited'))).toThrow();
    expect(() => checkRole('selfHosted.connection', { id: 'x' }, cx('owner'))).not.toThrow();
  });
});

describe('a self-hosted server', () => {
  it('pairs an owner only in self-hosted mode, its public addresses first in the link', async () => {
    const desktop = await makeCore();
    await expect(desktop.ctx.s.devices.startPairing(60, { role: 'owner' })).rejects.toThrow();
    const server = await makeServer();
    const info = await server.ctx.s.devices.startPairing(60, { role: 'owner' });
    expect(info.hosts.slice(0, 2).map((h) => h.host)).toEqual(['bots.example.com', '203.0.113.9']);
    expect(info.url).toContain('h=bots.example.com%2C203.0.113.9');
    expect(info.connectKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('is paired from its link over the channel, as its owner, and reached with the kept token', async () => {
    const server = await makeServer();
    const desktop = await makeCore({ secretBox: box, hostName: 'My PC' });
    const info = await server.ctx.s.devices.startPairing(60, { role: 'owner' });
    // the link as printed; the test reaches the server on loopback (`url`), as a typed address would
    const added = await desktop.ctx.s.selfHosted.add({ link: info.url, url: `127.0.0.1:${server.gateway.port}`, name: 'My VPS' });
    expect(added).toMatchObject({ name: 'My VPS', hostName: 'VPS', role: 'owner', publicUrl: `http://127.0.0.1:${server.gateway.port}` });
    expect(desktop.ctx.s.selfHosted.list().computers).toHaveLength(1);
    // the server sees one owner device, named after the desktop
    expect(server.ctx.s.devices.list()).toMatchObject([{ name: 'My PC', role: 'owner' }]);

    // kept sealed on disk, never in the list
    const file = readFileSync(join(desktop.ctx.paths.dataDir, 'self-hosted.json'), 'utf8');
    expect(file).toContain('"sealed":true');
    expect(JSON.stringify(desktop.ctx.s.selfHosted.list())).not.toContain('token');

    const conn = desktop.ctx.s.selfHosted.connection(added.id)!;
    expect(conn).toMatchObject({ publicUrl: added.publicUrl, role: 'owner', team: selfHostedTarget(added.id), hostName: 'My VPS' });
    expect(file).not.toContain(conn.token);

    // the token opens the server's gateway through the channel, as the owner
    const phone = await TestPhone.direct(`ws://127.0.0.1:${server.gateway.port}/secure`, conn.key);
    phones.push(phone);
    expect(JSON.parse(await phone.openGateway(1, conn.token, conn.deviceId))).toMatchObject({ ok: true, role: 'owner' });

    // the window's way there: this computer's own gateway passes the sealed frames through, to its owner alone
    const pipe = `ws://127.0.0.1:${desktop.gateway.port}/self-hosted/${added.id}/secure`;
    const piped = await TestPhone.direct(`${pipe}?token=${desktop.ownerToken}`, conn.key);
    phones.push(piped);
    expect(JSON.parse(await piped.openGateway(1, conn.token, conn.deviceId))).toMatchObject({ ok: true, role: 'owner' });
    await expect(TestPhone.direct(`${pipe}?token=nope`, conn.key)).rejects.toThrow();
    await expect(TestPhone.direct(`ws://127.0.0.1:${desktop.gateway.port}/self-hosted/sh_unknown/secure?token=${desktop.ownerToken}`, conn.key)).rejects.toThrow();

    // pairing again (a new link) keeps its place and id
    const again = await server.ctx.s.devices.startPairing(60, { role: 'owner' });
    const re = await desktop.ctx.s.selfHosted.add({ link: again.url, url: `127.0.0.1:${server.gateway.port}` });
    expect(re.id).toBe(added.id);
    expect(re.name).toBe('My VPS');
    expect(desktop.ctx.s.selfHosted.list().computers).toHaveLength(1);

    desktop.ctx.s.selfHosted.rename(added.id, 'Paris VPS');
    expect(desktop.ctx.s.selfHosted.list().computers[0]!.name).toBe('Paris VPS');
    desktop.ctx.s.selfHosted.remove(added.id);
    expect(desktop.ctx.s.selfHosted.list().computers).toEqual([]);
    expect(() => desktop.ctx.s.selfHosted.connection(added.id)).toThrow();
  });

  it('refuses a wrong code for good, and says when no address answers', async () => {
    const server = await makeServer();
    const desktop = await makeCore();
    const info = await server.ctx.s.devices.startPairing(60, { role: 'owner' });
    const wrong = buildPairUrl({ hosts: ['127.0.0.1'], port: server.gateway.port, code: info.code === '000000' ? '111111' : '000000', hostName: 'VPS', connectKey: info.connectKey! });
    await expect(desktop.ctx.s.selfHosted.add({ link: wrong, url: `127.0.0.1:${server.gateway.port}` })).rejects.toMatchObject({ code: 'pair_failed' });
    const nowhere = buildPairUrl({ hosts: ['127.0.0.1'], port: 1, code: info.code, hostName: 'VPS', connectKey: info.connectKey! });
    await expect(desktop.ctx.s.selfHosted.add({ link: nowhere })).rejects.toMatchObject({ code: 'unreachable' });
    await expect(desktop.ctx.s.selfHosted.add({ link: 'https://example.com' })).rejects.toMatchObject({ code: 'bad_link' });
    const keyless = buildPairUrl({ hosts: ['127.0.0.1'], port: server.gateway.port, code: info.code, hostName: 'VPS' });
    await expect(desktop.ctx.s.selfHosted.add({ link: keyless })).rejects.toMatchObject({ code: 'bad_link' });
    expect(desktop.ctx.s.selfHosted.list().computers).toEqual([]);
  });
});
