/**
 * A person's own server in the services: what a computer AppuBot hosts does that a server does differently (the relay
 * always wanted once claimed, Telegram polling, no pairing code, `SystemInfo.cloud` saying `self`) and what belongs
 * to the hosted computer alone (webhooks, team members, what its control API calls). Each beside the same call on a
 * hosted computer and on a Mac, which answer as they always did.
 */
import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { roomIdForPublicKey } from '@appubot/protocol';
import type { Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRelay } from '../testing/fakeRelay';
import { claim, coreOf, grantFor, HOSTED, serverCloud, type Kind } from '../testing/serverCore';
import { deviceLimitText } from './devices';
import { taughtOn } from './teach';

const roots: string[] = [];
const cores: Core[] = [];
const relays: FakeRelay[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop().catch(() => undefined);
  for (const r of relays) await r.close();
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function make(kind: Kind, extra: Partial<CoreDeps> = {}): Core {
  const root = mkdtempSync(join(tmpdir(), 'appubot-server-'));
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
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const device = (id: string) => ({ id, name: id, platform: 'ios' as const });

describe('AppuBot Connect on a server (connect.ts: wanted, set, reset)', () => {
  it('dials the relay from the claim on, with no device paired and whatever the settings say', async () => {
    const relay = await newRelay();
    const core = make('server', { connect: { relayUrl: relay.url, spreadMs: 0 } });
    core.services.settings.update({ connect: { enabled: false }, gateway: { ...core.services.settings.get().gateway, bind: 'loopback' } });
    // not claimed yet: nothing to be reached as
    await core.start();
    expect(core.services.connect.wanted()).toBe(false);
    await settle();
    expect(relay.hosts.size).toBe(0);
    expect(core.services.connect.connectInfo()).toBeUndefined();

    const { room } = claim(core);
    expect(core.services.connect.wanted()).toBe(true);
    await core.services.connect.start('claimed');
    await until(() => core.services.connect.info().state === 'up');
    expect(relay.hosts.has(room)).toBe(true);
    expect(core.services.devices.list()).toEqual([]);
    expect(core.services.system.info().connect).toMatchObject({ state: 'up', connectId: room });

    // no setting stops it: the switch, the gateway's bind, the last device going
    core.services.settings.update({ connect: { enabled: true } });
    core.services.settings.update({ connect: { enabled: false } });
    core.services.settings.update({ gateway: { ...core.services.settings.get().gateway, bind: 'tailscale' } });
    const [, paired] = await core.services.devices.pair({ grant: grantFor(core, 'phone'), device: device('phone') }, '203.0.113.9', undefined, 'connect');
    core.services.devices.revoke((paired as { deviceId: string }).deviceId);
    await settle();
    expect(core.services.connect.info().state).toBe('up');
    expect(relay.hosts.has(room)).toBe(true);
  });

  it('refuses connect.set and connect.reset: its room and key stay the ones it was claimed with', async () => {
    const relay = await newRelay();
    const core = make('server', { connect: { relayUrl: relay.url, spreadMs: 0 } });
    const { room } = claim(core);
    await core.start();
    await until(() => core.services.connect.info().state === 'up');
    const key = core.services.connect.key();
    await expect(core.services.connect.set(false)).rejects.toMatchObject({ code: 'unsupported' });
    await expect(core.services.connect.set(true)).rejects.toMatchObject({ code: 'unsupported' });
    await expect(core.services.connect.reset()).rejects.toMatchObject({ code: 'unsupported' });
    expect(core.services.connect.key()).toBe(key);
    expect(roomIdForPublicKey(core.services.connect.identity().edPublic)).toBe(room);
    expect(core.services.connect.info().state).toBe('up');
    expect(core.services.settings.get().connect.enabled).toBe(true);
  });

  it('a hosted computer never wants the relay, and a Mac only with a phone to reach it; both still take connect.set', async () => {
    const relay = await newRelay();
    const hosted = make('hosted', { connect: { relayUrl: relay.url, spreadMs: 0 } });
    await hosted.start();
    const info = await hosted.services.devices.startPairing(120, { role: 'owner' });
    expect(info.connectId).toBeUndefined();
    await hosted.services.devices.pair({ code: info.code, device: device('mac') }, '203.0.113.9', undefined, 'cloud');
    expect(hosted.services.connect.wanted()).toBe(false);
    expect((await hosted.services.connect.set(false)).state).toBe('off');
    expect(hosted.services.settings.get().connect.enabled).toBe(false);

    const mac = make('mac', { connect: { relayUrl: relay.url, spreadMs: 0 } });
    await mac.start();
    expect(mac.services.connect.wanted()).toBe(false);
    const open = await mac.services.devices.startPairing(120);
    expect(open.connectId).toMatch(/^[a-z2-7]{26}$/);
    expect(mac.services.connect.wanted()).toBe(true);
    expect((await mac.services.connect.set(false)).state).toBe('off');
    expect(mac.services.connect.wanted()).toBe(false);
    await settle();
    expect(relay.hosts.size).toBe(0);
  });
});

describe('Telegram on a server (telegramRunner.ts, channels.ts)', () => {
  /** Telegram's API, faked (the core's `deps.fetch`): every call, and what getWebhookInfo answers */
  function telegram(webhook = '') {
    const calls: { method: string; params: Record<string, unknown> }[] = [];
    const state = { webhook };
    const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = /api\.telegram\.org\/bot[^/]+\/(\w+)/.exec(url)?.[1];
      if (!method) throw new Error(`unexpected fetch ${url}`);
      let params: Record<string, unknown> = {};
      try { params = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}; } catch { /* multipart */ }
      calls.push({ method, params });
      // a long poll that comes back empty
      if (method === 'getUpdates') await new Promise((r) => setTimeout(r, 40));
      const result = method === 'getMe' ? { id: 7, is_bot: true, first_name: 'Ledger', username: 'ledger_bot' }
        : method === 'getWebhookInfo' ? { url: state.webhook, has_custom_certificate: false, pending_update_count: 0 }
          : method === 'setWebhook' ? (state.webhook = String(params.url), true)
            : method === 'getUpdates' ? []
              : true;
      return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    return { calls, state, fetcher, count: (m: string) => calls.filter((c) => c.method === m).length };
  }
  async function channelOn(core: Core) {
    await core.start();
    const ch = core.services.channels.add({ botId: core.services.bots.list()[0]!.id });
    await core.services.channels.configure({ id: ch.id, token: '123:abc', enabled: true });
    return ch.id;
  }
  const statusOf = (core: Core, id: string) => core.services.channels.list().find((c) => c.id === id)!;

  it('polls, as a Mac does: no webhook is set and no webhook route answers', async () => {
    for (const kind of ['server', 'mac'] as const) {
      const tg = telegram();
      const core = make(kind, { fetch: tg.fetcher });
      if (kind === 'server') claim(core);
      const id = await channelOn(core);
      await until(() => tg.count('getUpdates') > 0);
      expect([kind, tg.count('setWebhook')]).toEqual([kind, 0]);
      expect(statusOf(core, id)).toMatchObject({ status: 'running', botUsername: 'ledger_bot' });
      // no /telegram/:id there (the gateway never mounts it without a public door)
      const webhook = vi.spyOn(core.services.channels, 'webhook');
      const res = await fetch(`http://127.0.0.1:${core.gateway.port}/telegram/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
      expect(res.status).toBe(404);
      expect(webhook).not.toHaveBeenCalled();
      await core.stop();
    }
  });

  it('a hosted computer still sets its webhook and takes deliveries on its route', async () => {
    const tg = telegram();
    const core = make('hosted', { fetch: tg.fetcher });
    const id = await channelOn(core);
    expect(tg.calls.find((c) => c.method === 'setWebhook')!.params.url).toBe(`${HOSTED.publicUrl}/telegram/${id}`);
    expect(tg.count('getUpdates')).toBe(0);
    const webhook = vi.spyOn(core.services.channels, 'webhook');
    await fetch(`http://127.0.0.1:${core.gateway.port}/telegram/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(webhook).toHaveBeenCalledTimes(1);
  });

  it('a token whose webhook is another computer’s is left alone, as on a Mac', async () => {
    const tg = telegram('https://ab12cd34ef.agent37.app/telegram/ch_other');
    const core = make('server', { fetch: tg.fetcher });
    claim(core);
    const id = await channelOn(core);
    expect(statusOf(core, id).status).toBe('error');
    expect(tg.count('setWebhook') + tg.count('deleteWebhook') + tg.count('getUpdates')).toBe(0);
  });

  it('has no webhooks to set again: when its plan is back, and after a wake', async () => {
    for (const kind of ['server', 'hosted'] as const) {
      const tg = telegram();
      const core = make(kind, { fetch: tg.fetcher });
      if (kind === 'server') claim(core);
      const id = await channelOn(core);
      const resume = vi.spyOn(core.services.channels, 'resumeWebhooks');
      core.services.system.setCloudState({ state: 'on-hold' });
      core.services.system.setCloudState({ state: 'ok' });
      expect([kind, resume.mock.calls.length]).toEqual([kind, kind === 'hosted' ? 1 : 0]);
      const runner = (core.services.channels as unknown as { runners: Map<string, { recheckWebhook(): Promise<void> }> }).runners.get(id)!;
      const recheck = vi.spyOn(runner, 'recheckWebhook');
      await core.services.channels.afterWake('test');
      expect([kind, recheck.mock.calls.length]).toEqual([kind, kind === 'hosted' ? 1 : 0]);
      await core.stop();
    }
  });
});

describe('devices on a server (devices.ts)', () => {
  const member = { id: 'acc_bob', email: 'bob@acme.test' };

  it('pairing.start is refused, for an owner too: a device pairs by grant only', async () => {
    const core = make('server');
    claim(core);
    await expect(core.services.devices.startPairing(120)).rejects.toMatchObject({ code: 'unsupported' });
    await expect(core.services.devices.startPairing(120, { role: 'owner' })).rejects.toMatchObject({ code: 'unsupported' });
    await expect(core.services.devices.startPairing(120, { member })).rejects.toMatchObject({ code: 'unsupported' });
    expect(core.services.devices.pairingInfo()).toBeNull();
    expect(core.ctx.auth.pairing).toBeNull();
    // and its owner device comes from a grant
    const [status, body] = await core.services.devices.pair({ grant: grantFor(core, 'mac'), device: device('mac') }, '203.0.113.9', undefined, 'connect');
    expect([status, (body as { role: string }).role]).toEqual([200, 'owner']);
  });

  it('a hosted computer pairs an owner and a team member by code; a Mac neither', async () => {
    const hosted = make('hosted');
    const info = await hosted.services.devices.startPairing(120, { role: 'owner', member });
    const [, body] = await hosted.services.devices.pair({ code: info.code, device: device('mac') }, '203.0.113.9', undefined, 'cloud');
    expect((body as { role: string }).role).toBe('owner');
    expect(hosted.ctx.store.devices.get().devices[0]).toMatchObject({ memberId: 'acc_bob' });

    const mac = make('mac');
    await expect(mac.services.devices.startPairing(120, { role: 'owner' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(mac.services.devices.startPairing(120, { member })).rejects.toMatchObject({ code: 'forbidden' });
    expect((await mac.services.devices.startPairing(120)).code).toMatch(/^\d{6}$/);
  });

  it('what only the control API calls is refused there, as on a Mac: the device list, a restore, an owner role for a member', () => {
    for (const kind of ['server', 'mac'] as const) {
      const core = make(kind);
      if (kind === 'server') claim(core);
      expect(() => core.services.devices.snapshot()).toThrow(/Only an AppuBot Cloud computer/);
      expect(() => core.services.devices.mergeSnapshot({ devices: [], revoked: [], removedMembers: [], at: 1 })).toThrow(/Only an AppuBot Cloud computer/);
      expect(() => core.services.devices.setMemberRole('acc_bob', 'owner')).toThrow(/owner devices/);
    }
    const hosted = make('hosted');
    expect(hosted.services.devices.snapshot()).toMatchObject({ devices: [], revoked: [] });
    expect(hosted.services.devices.mergeSnapshot({ devices: [], revoked: [], removedMembers: [], at: 1 })).toEqual({ added: 0, removed: 0 });
    expect(hosted.services.devices.setMemberRole('acc_bob', 'owner')).toBe(0);
  });

  it('the limit’s words: a hosted computer’s are its own, a server reads as the computer it is', () => {
    expect(deviceLimitText('cloud')).toMatch(/^Your AppuBot computer already has 3 devices paired/);
    expect(deviceLimitText('mac')).toMatch(/^This \S+ already has 3 devices paired/);
    expect(deviceLimitText('mac')).not.toMatch(/AppuBot computer|Cloud/);
  });
});

describe('what a server says of itself (system.ts, teach.ts)', () => {
  it('SystemInfo.cloud: host self and no public address on a server; the address and no host on a hosted computer; nothing on a Mac', () => {
    const server = make('server');
    claim(server);
    // even with an address left in its wiring, a server names none
    server.ctx.deps.cloud!.publicUrl = 'https://stale.agent37.app';
    expect(server.services.system.info().cloud).toEqual({ state: 'ok', host: 'self' });
    expect(server.services.system.cloudInfo()).toEqual({ state: 'ok', host: 'self' });
    // the backend's word still reaches it (a paused server)
    expect(server.services.system.setCloudState({ state: 'on-hold', resetsAt: 5 })).toEqual({ state: 'on-hold', resetsAt: 5, host: 'self' });

    const hosted = make('hosted');
    expect(hosted.services.system.info().cloud).toEqual({ state: 'ok', publicUrl: HOSTED.publicUrl });
    const named = make('hosted', { cloud: { ...HOSTED, host: 'a37' } });
    expect(named.services.system.info().cloud).toEqual({ state: 'ok', publicUrl: HOSTED.publicUrl });

    const mac = make('mac');
    expect(mac.services.system.info().cloud).toBeUndefined();
    expect('cloud' in mac.services.system.info()).toBe(false);
  });

  it('a recording was made on "this server" there, on the AppuBot computer when hosted, on the Mac by name', () => {
    expect(taughtOn({ cloud: serverCloud() })).toBe('server (my own server, through its screen)');
    expect(taughtOn({ cloud: HOSTED })).toBe('computer (my AppuBot computer, through its screen)');
    expect(taughtOn({}, 'darwin')).toBe('Mac');
    expect(taughtOn({}, 'win32')).toBe('PC');
  });
});

describe('a paused server answers a message (chat.ts)', () => {
  it('with its own line instead of a turn: a plan renewed brings it back, and nothing about payment or deletion', () => {
    const server = make('server');
    claim(server);
    const bot = server.services.bots.create({ name: 'Ada', job: 'Tests', providerId: 'claude-code', computerUse: false });
    for (const state of ['on-hold', 'export-only'] as const) {
      server.services.system.setCloudState({ state });
      const r = server.services.chat.send({ botId: bot.id, text: 'hello?', attachments: [], images: [] }, 'channel');
      const reply = server.services.threads.messages(r.userMessage.threadId).find((m) => m.id === r.agentMessageId)!;
      expect(reply).toMatchObject({ role: 'agent', via: 'system', status: 'complete', stopReason: 'cloud_paused' });
      expect(reply.parts[0]).toMatchObject({ type: 'text', text: 'This server is paused. Renew a plan in Settings › Billing to use it again.' });
    }
    // a hosted computer keeps its own words
    const hosted = make('hosted');
    hosted.services.system.setCloudState({ state: 'on-hold' });
    const other = hosted.services.bots.create({ name: 'Ada', job: 'Tests', providerId: 'claude-code', computerUse: false });
    const h = hosted.services.chat.send({ botId: other.id, text: 'hello?', attachments: [], images: [] }, 'channel');
    expect(hosted.services.threads.messages(h.userMessage.threadId).find((m) => m.id === h.agentMessageId)!.parts[0]).toMatchObject({ text: expect.stringMatching(/^Your AppuBot computer is paused: the payment didn’t go through/) });
  });
});

describe('team members and the web account’s sign-in (bots.ts, composio.ts)', () => {
  it('a bot carries a member only on a hosted computer', async () => {
    const made: Record<string, string | undefined> = {};
    const moved: Record<string, string | undefined> = {};
    for (const kind of ['server', 'hosted', 'mac'] as const) {
      const core = make(kind);
      if (kind === 'server') claim(core);
      await core.start();
      // a device paired for a person, as a team's computer keeps them (written straight in: only a hosted one pairs them)
      core.ctx.store.devices.update((f) => ({ ...f, devices: [...f.devices, { id: 'dev_bob', name: 'Bob', platform: 'ios', role: 'full', pairedAt: 1, online: false, tokenHash: 'h', memberId: 'acc_bob', memberEmail: 'bob@acme.test' }] }));
      const bot = core.services.bots.create({ name: 'Bo', providerId: core.services.settings.get().defaultProviderId } as never, { memberId: 'acc_bob' });
      made[kind] = bot.memberId;
      const first = core.services.bots.list()[0]!;
      moved[kind] = core.services.bots.update(first.id, { memberId: 'acc_bob' }).memberId;
    }
    expect(made).toEqual({ server: undefined, hosted: 'acc_bob', mac: undefined });
    expect(moved).toEqual({ server: undefined, hosted: 'acc_bob', mac: undefined });
  });

  it('the web account’s app sign-in (the control API’s) is refused there, as on a Mac', async () => {
    for (const kind of ['server', 'mac'] as const) {
      const core = make(kind);
      if (kind === 'server') claim(core);
      await expect(core.services.composio.signInForWeb('https://account.example/account/apps/return')).rejects.toMatchObject({ code: 'invalid_params' });
    }
  });
});
