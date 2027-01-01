/**
 * Phones, chat apps and other computers come with a paid plan once the account service says so (reach.ts): what a pass, a
 * slip and the catalog mean for this computer, and that a lock closes every way in and keeps what is saved.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPrivateKey, sign } from 'node:crypto';
import { CONNECT_PEER_HEADER, CONNECT_TICKET_CONTEXT, SECURE_PEER_HEADER, createIdentity, roomIdForPublicKey, toBase64Url, type Identity } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import type { MessengerTransport } from './messengers';

const DAY = 24 * 3600_000;
const SERVICE = createIdentity();
const NOW = 1_800_000_000_000;
const roots: string[] = [];
const cores: Core[] = [];
afterEach(async () => {
  for (const c of cores.splice(0)) await c.stop().catch(() => undefined);
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** what the account service signs for `core`: `more` as its reach.ts adds it */
function signed(core: Core, more: Record<string, unknown>, by: Identity = SERVICE): string {
  const enc = new TextEncoder();
  const room = roomIdForPublicKey(core.services.connect.identity().edPublic);
  const payload = enc.encode(JSON.stringify({ r: room, a: 'acc_1', e: Math.floor((Date.now() + 2 * DAY) / 1000), ...more }));
  const head = enc.encode(CONNECT_TICKET_CONTEXT);
  const text = new Uint8Array(head.length + payload.length);
  text.set(head); text.set(payload, head.length);
  return `v1.${toBase64Url(payload)}.${toBase64Url(new Uint8Array(sign(null, text, createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), by.edSecret]), format: 'der', type: 'pkcs8' }))))}`;
}
const PAID = { k: Math.floor((NOW + 7 * DAY) / 1000) };
const SLIP = { n: 'plan' };

function make(o: { fetch?: typeof fetch; signedIn?: boolean; root?: string; cloud?: CoreDeps['cloud']; catalog?: object } = {}) {
  const root = o.root ?? mkdtempSync(join(tmpdir(), 'appubot-reach-'));
  if (!o.root) roots.push(root);
  const dataDir = join(root, 'data');
  mkdirSync(dataDir, { recursive: true });
  if (o.signedIn !== false) writeFileSync(join(dataDir, 'cloud-account.json'), JSON.stringify({ token: 'session', sealed: false, email: 'ada@example.com', signedInAt: 1 }));
  const clock = { now: NOW };
  const core = createCore({
    paths: { dataDir, botsRoot: join(root, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, accountRequired: true,
    ...(o.catalog ? { cloudBackendUrl: 'https://cloud.test/' } : {}),
    cloudFetch: async (url) => (o.catalog && String(url instanceof Request ? url.url : url).includes('/billing/catalog')
      ? new Response(JSON.stringify(o.catalog), { status: 200, headers: { 'content-type': 'application/json' } })
      : new Response('{"error":{"code":"not_found","message":"no"}}', { status: 404, headers: { 'content-type': 'application/json' } })),
    reach: { passKey: toBase64Url(SERVICE.edPublic), now: () => clock.now },
    ...(o.cloud ? { cloud: o.cloud } : {}), ...(o.fetch ? { fetch: o.fetch } : {}),
  });
  cores.push(core);
  let answer: Record<string, unknown> | null = null;
  const asked = { n: 0 };
  core.services.cloudAccount.connectTicket = async () => { asked.n++; return answer ? { ticket: signed(core, answer), expiresAt: Date.now() + 2 * DAY } : null; };
  return { core, reach: core.services.reach, clock, root, asked, answers: (a: Record<string, unknown> | null) => { answer = a; } };
}

describe('whether this computer is reached from outside', () => {
  it('nothing changes while the rule is off: signed out, no answer yet, or a pass as today', () => {
    expect(make({ signedIn: false }).reach.open()).toBe(true);
    const { core, reach } = make();
    expect(reach.open()).toBe(true);
    reach.got(signed(core, {}));
    expect(reach.open()).toBe(true);
    expect(core.services.system.info().reach).toBeUndefined();
  });

  it('goes by the catalog’s own word: without reachPlan nothing changes, with it someone signed out is locked', async () => {
    const catalog = { plans: [], asOf: 1, freeCloud: { days: 7, credits: 1, aiCredits: 2 }, requireSignIn: true };
    for (const c of [catalog, { ...catalog, reachPlan: false }]) {
      const { core, reach, root } = make({ signedIn: false, catalog: c });
      expect((await core.services.cloudAccount.status(true)).catalog).toMatchObject({ requireSignIn: true });
      expect(reach.open()).toBe(true);
      expect(() => reach.require()).not.toThrow();
      expect(core.services.system.info().reach).toBeUndefined();
      expect(existsSync(join(root, 'data', 'reach.json'))).toBe(false);
    }
    const { core, reach } = make({ signedIn: false, catalog: { ...catalog, reachPlan: true } });
    await core.services.cloudAccount.status(true);
    expect(reach.open()).toBe(false);
    expect(core.services.system.info().reach).toBe('plan');
  });

  it('a slip locks it, and a paid answer opens it for 7 days with no other', () => {
    const { core, reach, clock } = make();
    reach.got(signed(core, SLIP));
    expect(reach.open()).toBe(false);
    expect(core.services.system.info().reach).toBe('plan');
    reach.got(signed(core, PAID));
    expect(reach.open()).toBe(true);
    clock.now += 7 * DAY - 60_000;
    expect(reach.open()).toBe(true);
    clock.now += 60_000;
    expect(reach.open()).toBe(false);
  });

  it('keeps its last answer over a restart, and takes none that isn’t signed for it', () => {
    const a = make();
    a.reach.got(signed(a.core, SLIP));
    a.reach.got(signed(a.core, PAID, createIdentity()));
    a.reach.got(signed(make().core, PAID));
    expect(a.reach.open()).toBe(false);
    const b = make({ root: a.root });
    expect(b.reach.open()).toBe(false);
  });

  it('signed out counts as no plan once the catalog says the rule is on, and the last person’s answer goes', () => {
    const out = make({ signedIn: false });
    out.reach.accountRead({ ruled: true, plan: '' });
    expect(out.reach.open()).toBe(false);
    out.reach.accountRead({ ruled: false, plan: '' });
    expect(out.reach.open()).toBe(true);
    const { core, reach, root } = make();
    reach.got(signed(core, PAID));
    core.services.cloudAccount.isSignedIn = () => false;
    reach.signedOut();
    expect(reach.open()).toBe(false);
    expect(JSON.parse(readFileSync(join(root, 'data', 'reach.json'), 'utf8'))).toEqual({ ruled: true });
  });

  it('asks at once when the plan changes or the rule turns on, and not on every read', async () => {
    const { reach, asked, answers } = make();
    answers(SLIP);
    reach.accountRead({ ruled: false, plan: 'free' });
    expect(asked.n).toBe(0);
    reach.accountRead({ ruled: true, plan: 'free' });
    await expect.poll(() => reach.open()).toBe(false);
    for (let i = 0; i < 5; i++) reach.accountRead({ ruled: true, plan: 'free' });
    expect(asked.n).toBe(1);
    answers(PAID);
    reach.accountRead({ plan: 'starter' });
    await expect.poll(() => reach.open()).toBe(true);
    expect(asked.n).toBe(2);
  });

  it('a cloud computer or a server never locks', () => {
    const cloud: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 };
    const { core, reach } = make({ cloud });
    reach.got(signed(core, SLIP));
    expect(reach.open()).toBe(true);
  });
});

describe('locked', () => {
  it('no way in from outside, for a phone paired before too, and this computer’s own programs go on', async () => {
    const { core, reach } = make();
    core.services.settings.update({ gateway: { ...core.services.settings.get().gateway, bind: 'all', requireTailscalePeer: false } });
    core.services.connect.active = () => true;
    const info = await core.services.devices.startPairing(300);
    await core.services.devices.pair({ code: info.code, device: { id: 'phone', name: 'Phone', platform: 'ios' } }, '192.168.1.5', undefined, 'lan');
    const ways: [string, string, Record<string, string>][] = [
      ['Wi-Fi', '192.168.1.5', {}], ['Tailscale', '100.64.0.9', {}],
      ['Wi-Fi channel', '127.0.0.1', { [SECURE_PEER_HEADER]: '192.168.1.5' }], ['relay', '127.0.0.1', { [CONNECT_PEER_HEADER]: '203.0.113.9' }],
    ];
    const { gateway } = core;
    const inFrom = async () => Object.fromEntries(await Promise.all(ways.map(async ([name, ip, h]) => [name, (await gateway.checkPeer(ip, h)).ok])));
    expect(await inFrom()).toEqual({ 'Wi-Fi': true, Tailscale: true, 'Wi-Fi channel': true, relay: true });
    reach.got(signed(core, SLIP));
    expect(await inFrom()).toEqual({ 'Wi-Fi': false, Tailscale: false, 'Wi-Fi channel': false, relay: false });
    expect(await gateway.checkPeer('127.0.0.1', {})).toMatchObject({ ok: true, route: 'local' });
    await expect(core.services.devices.startPairing(300)).rejects.toMatchObject({ code: 'plan_required' });
    expect(core.services.devices.list().map((d) => d.name)).toEqual(['Phone']);
    reach.got(signed(core, PAID));
    expect(await inFrom()).toEqual({ 'Wi-Fi': true, Tailscale: true, 'Wi-Fi channel': true, relay: true });
  });

  it('chat apps go quiet with their setup kept, and answer again with a plan', async () => {
    const { core, reach } = make();
    const { bots, messengers, channels } = core.services;
    const bot = bots.create({ name: 'Scout', color: '#3B82F6', providerId: 'claude-code' });
    let up = 0;
    const tr = { start: async () => { up++; return { handle: 'scout' }; }, stop: async () => { up--; } } as unknown as MessengerTransport;
    messengers.transports.discord = () => tr;
    const m = messengers.add({ kind: 'discord', botId: bot.id });
    await messengers.configure({ id: m.id, tokens: { bot: 'token' } });
    expect(up).toBe(1);
    reach.got(signed(core, SLIP));
    await channels.peopleChanged();
    expect(up).toBe(0);
    await messengers.configure({ id: m.id, enabled: true });
    expect(up).toBe(0);
    expect(messengers.list()).toMatchObject([{ id: m.id, enabled: true, signedIn: true, status: 'stopped' }]);
    reach.got(signed(core, PAID));
    await channels.peopleChanged();
    expect(up).toBe(1);
  });

  it('Telegram too: it stops asking for messages, keeps its token, and starts again with a plan', async () => {
    const asked: string[] = [];
    const telegram = (async (input: string | URL | Request) => {
      const method = /\/bot[^/]+\/(\w+)/.exec(String(input instanceof Request ? input.url : input))![1]!;
      asked.push(method);
      if (method === 'getUpdates') await new Promise((r) => setTimeout(r, 20));
      const result = method === 'getMe' ? { id: 7, is_bot: true, first_name: 'Scout', username: 'scout_bot' } : method === 'getWebhookInfo' ? { url: '', has_custom_certificate: false, pending_update_count: 0 } : method === 'getUpdates' ? [] : true;
      return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const { core, reach } = make({ fetch: telegram });
    const { channels, bots } = core.services;
    const bot = bots.create({ name: 'Scout', color: '#3B82F6', providerId: 'claude-code' });
    const ch = channels.add({ botId: bot.id });
    expect(await channels.configure({ id: ch.id, token: '123456789:AAHq8f9VQ1x7Yz2kLmNoPqRsTuVwXyZ01234', enabled: true })).toMatchObject({ status: 'running' });
    reach.got(signed(core, SLIP));
    await channels.peopleChanged();
    await new Promise((r) => setTimeout(r, 60));
    const at = asked.length;
    await channels.configure({ id: ch.id, enabled: true });
    await channels.afterWake('a wake');
    await new Promise((r) => setTimeout(r, 100));
    expect(asked.length).toBe(at);
    expect(channels.list()).toMatchObject([{ id: ch.id, enabled: true, status: 'stopped', botUsername: 'scout_bot' }]);
    expect(channels.stored(ch.id)?.token).toBeTruthy();
    reach.got(signed(core, PAID));
    await channels.peopleChanged();
    expect(channels.list()).toMatchObject([{ status: 'running' }]);
    await channels.stop();
  });
});
