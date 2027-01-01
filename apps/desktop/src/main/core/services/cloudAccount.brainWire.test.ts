/**
 * The account's brain as a gateway, from the Mac's side (cloudAccount.ts, brainWire.ts): against a stand-in backend
 * whose overview says the brain is on or off and whose gateway answers or doesn't. Pinned: nothing about the gateway
 * is asked while the account's brain is off; with it on, the view says `brainWire` once the gateway answered, and
 * the brain's own frames are then followed for the account alone (no socket); the window's ticket is the gateway
 * socket's address, refused with the backend's code; and a gateway that goes away puts the brain's own frames back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { CloudFakeBackend } from './cloudFake';

let mac: Core;
let root: string;
let fake: CloudFakeBackend;
let hidden = true;
const raised: string[] = [];
const st = { brain: false, held: false, wire: 404 as 200 | 404 | 403, ticket: 200 as 200 | 403, sandbox: 'none' as 'none' | 'starting' | 'ready', sandboxError: '', credits: false, shared: false };
const asked: string[] = [];
const ticketsFor: unknown[] = [];
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const backend: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = (init?.method ?? 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/v1/, '');
  if (path === '/overview' && method === 'GET') {
    const o = await (await fake.fetch(input, init)).json() as Record<string, unknown>;
    if (!st.shared) return json(200, { ...o, ...(st.brain ? { brain: true } : {}), ...(st.held ? { brainHeld: true } : {}) });
    const team = { id: 'acc_sam', name: 'Sam', role: 'member', members: 2, used: 2, minMembers: 1, maxMembers: 3, people: [], canManage: false, workspace: true };
    return json(200, { ...o, account: { ...(o.account as object), teams: [team] }, teams: [{ team, computer: { state: 'stopped', noticeSeq: 0 }, brain: true }] });
  }
  if (path === '/plans') { asked.push(`${method} ${path}${url.search}`); return json(200, { plans: [], signIn: null }); }
  if (path.startsWith('/credits')) {
    asked.push(`${method} ${path}${url.search}`);
    if (!st.credits) return json(404, { error: { code: 'not_found', message: 'No such route.' } });
    if (path === '/credits') return json(200, { left: 41.2, level: 'low', month: { left: 41.2, total: 200, endsAt: 1_800_000_000_000, next: 200 }, bought: 0, restricted: [] });
    return json(200, { entries: [{ id: 'e1', type: 'use', kind: 'computer', credits: -1.42, at: 1_799_000_000_000 }] });
  }
  if (path.startsWith('/brain')) {
    asked.push(`${method} ${path}${url.searchParams.has('account') ? url.search : ''}`);
    if (path === '/brain/gw/api/health') return st.wire === 200 ? json(200, { ok: true, version: 'cloud', hostName: 'AppuBot Cloud' }) : json(st.wire, { error: { code: st.wire === 404 ? 'not_found' : 'brain_off', message: 'no' } });
    if (path === '/brain/ticket' && method === 'POST') ticketsFor.push(JSON.parse(String(init?.body ?? '{}')));
    if (path === '/brain/ticket' && method === 'POST') return st.ticket === 200 ? json(200, { ticket: 'bt1.x.y', url: 'wss://cloud.test/v1/brain/socket?ticket=bt1.x.y', expiresAt: Date.now() + 60_000 }) : json(403, { error: { code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' } });
    if (path === '/brain' && method === 'GET') return json(200, { enabled: true, plan: 'free', caps: null, usage: null, home: null });
    // made by the second look at it after a start
    if (path.startsWith('/brain/sandbox') && st.sandboxError) return path.endsWith('/screen') ? json(409, { error: { code: 'not_ready', message: 'Not ready yet.' } }) : json(200, { phase: 'none', error: { code: 'failed', message: st.sandboxError } });
    if (path === '/brain/sandbox' && method === 'GET') { const phase = st.sandbox; if (phase === 'starting') st.sandbox = 'ready'; return json(200, { phase }); }
    if (path === '/brain/sandbox/start' && method === 'POST') { if (st.sandbox === 'none') st.sandbox = 'starting'; return json(200, { phase: st.sandbox }); }
    if (path === '/brain/sandbox/screen' && method === 'POST') {
      if (st.sandbox !== 'ready') return json(409, { error: { code: 'not_ready', message: 'Not ready yet.' } });
      return json(200, { desktop: 'wss://sbx.test/websockify?a37_token=t', live: 'wss://sbx.test/live?t=1', expiresAt: Date.now() + 60_000 });
    }
    if (path === '/brain/access-log' && method === 'GET') return json(200, { items: [{ at: 1_700_000_000_000, action: 'vault.release', actor: 'system', reason: 'Scout signed in to github.com' }] });
    return json(404, { error: { code: 'not_found', message: 'no' } });
  }
  return fake.fetch(input, init);
};

const base = (dir: string, extra: Partial<CoreDeps>): CoreDeps => ({
  paths: { dataDir: join(dir, 'data'), botsRoot: join(dir, 'bots'), filesDir: join(dir, 'data', 'files'), logsDir: join(dir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
  version: '0.0.0-test', hostName: 'Sarthak’s Mac', log: silentLogger, validate: true, port: 0, quiet: true,
  computerBackends: () => [], helperTransport: () => null,
  ...extra,
});

const until = async (test: () => boolean, ms = 5_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-brain-wire-'));
  fake = new CloudFakeBackend({ state: 'no-plan', pairing: async () => { throw new Error('no computer'); }, publicUrl: () => 'http://127.0.0.1:1' });
  mac = createCore(base(join(root, 'mac'), { cloudBackendUrl: 'https://cloud.test/', cloudFetch: backend, windowHidden: () => hidden, nativeNotify: (title) => { raised.push(title); return undefined; } }));
  await mac.start();
  const acc = mac.services.cloudAccount;
  const { state } = await acc.startSignIn();
  await acc.finishSignIn({ code: 'the-code', state });
}, 30_000);

afterAll(async () => {
  await mac?.stop();
  fake?.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('the brain’s gateway on the Mac’s account', () => {
  it('the account’s brain off: nothing about the brain is asked, and the view says nothing of a gateway', async () => {
    const v = await mac.services.cloudAccount.refresh();
    await new Promise((r) => setTimeout(r, 50));
    expect(v.brain).toBeUndefined();
    expect(v.brainWire).toBeUndefined();
    expect(v.brainHeld).toBeUndefined();
    expect(asked).toEqual([]);
  });

  it('a brain its plan stopped is said while the account says it, and nothing is asked of it', async () => {
    st.held = true;
    expect(await mac.services.cloudAccount.refresh()).toMatchObject({ brainHeld: true });
    st.held = false;
    expect((await mac.services.cloudAccount.refresh()).brainHeld).toBeUndefined();
    await new Promise((r) => setTimeout(r, 50));
    expect(asked).toEqual([]);
  });

  it('the brain on with no gateway on the backend (brain.wire off): its own frames as before', async () => {
    asked.length = 0;
    st.brain = true;
    await mac.services.cloudAccount.refresh();
    await until(() => asked.includes('GET /brain/gw/api/health'));
    await new Promise((r) => setTimeout(r, 50));
    const v = await mac.services.cloudAccount.refresh();
    expect(v.brain).toBe(true);
    expect(v.brainWire).toBeUndefined();
    expect(mac.services.cloudAccount.brain.on).toBe(true);
    expect(mac.services.cloudAccount.brain.wired).toBe(false);
    // asked once, not with every read
    expect(asked.filter((a) => a === 'GET /brain/gw/api/health')).toHaveLength(1);
  });

  it('the gateway answering: the view says so, and the brain’s own frames follow the account alone, and this core links to it', async () => {
    st.wire = 200;
    // a new answer is asked for once the old one is stale: a fresh look, as after a sign-in
    mac.services.cloudAccount.wire.reset();
    asked.length = 0;
    await mac.services.cloudAccount.refresh();
    await until(() => mac.services.cloudAccount.brain.wired);
    const v = await mac.services.cloudAccount.refresh();
    expect(v.brainWire).toBe(true);
    expect(mac.services.cloudAccount.brain.wired).toBe(true);
    // the next launch opens on it at once
    expect(JSON.parse((JSON.parse(readFileSync(join(root, 'mac', 'data', 'cloud-view.json'), 'utf8')) as { data: string }).data)).toMatchObject({ brainWire: true });
    // this core's own link to the gateway (the menu bar's and Hey Appu's cloud bots) is held too
    expect(mac.services.cloudAccount.link.on).toBe(true);
  });

  it('its notices go to the window as they come, with the cloud they are from; hidden, the OS raises them too', async () => {
    const heard: unknown[] = [];
    const off = mac.ctx.bus.on((e) => { if (e.event === 'cloudAccount.notice') heard.push(e.payload); });
    const say = (mac.services.cloudAccount.link as unknown as { deps: { onNotice(n: unknown): void } }).deps.onNotice;
    const n = { id: 'ntf_1', title: 'Scout', body: 'Which one?', level: 'warning', kind: 'question', threadId: 'thr_1', ts: 1 };
    hidden = false;
    say(n);
    expect(raised).toEqual([]);
    hidden = true;
    say({ ...n, id: 'ntf_2' });
    off();
    expect(raised).toEqual(['Scout']);
    const { ts: _ts, ...kept } = n;
    expect(heard).toEqual([{ ...kept, computer: 'cloud' }, { ...kept, id: 'ntf_2', computer: 'cloud' }]);
  });

  it('a kind switched off here stays away: by what the cloud says it is about, else by its question or approval', async () => {
    const s = mac.services.settings;
    const before = s.get().notifications;
    s.update({ notifications: { ...before, off: ['routine', 'question'] } });
    raised.length = 0;
    const say = (mac.services.cloudAccount.link as unknown as { deps: { onNotice(n: unknown): void } }).deps.onNotice;
    const n = { id: 'ntf_1', body: 'x', level: 'success', threadId: 'thr_1', ts: 1 };
    say({ ...n, title: 'A routine', about: 'routine' });
    say({ ...n, title: 'A question', kind: 'question' });
    say({ ...n, title: 'A reply', about: 'done' });
    say({ ...n, title: 'From before' });
    s.update({ notifications: before });
    expect(raised).toEqual(['A reply', 'From before']);
  });

  it('a ticket for the window is the gateway socket’s address, and this Mac’s pairing id is its device', async () => {
    const t = await mac.services.cloudAccount.brainWireTicket();
    expect(t.url).toBe('wss://cloud.test/v1/brain/gw/ws?ticket=bt1.x.y');
    expect(mac.services.cloudAccount.brainWireDevice()).toMatch(/^[\w-]{6,80}$/);
  });

  it('the gateway’s files only, with the session', async () => {
    await expect(mac.services.cloudAccount.brainWireFetch('/v1/account')).rejects.toMatchObject({ code: 'bad_path' });
    const r = await mac.services.cloudAccount.brainWireFetch('/files/f_1');
    expect(r.status).toBe(404);
    expect(asked).toContain('GET /brain/gw/files/f_1');
  });

  it('Usage Credits: the account’s balance and a page of its history; nothing to show while the backend has them off', async () => {
    const acc = mac.services.cloudAccount;
    expect(await acc.credits()).toBeNull();
    st.credits = true;
    asked.length = 0;
    expect(await acc.credits()).toMatchObject({ left: 41.2, level: 'low', month: { total: 200 } });
    expect((await acc.creditsHistory('c 1')).entries.map((e) => e.credits)).toEqual([-1.42]);
    expect(asked).toEqual(['GET /credits', 'GET /credits/history?cursor=c%201']);
  });

  it('the access log of an account whose cloud is its brain is the brain’s', async () => {
    asked.length = 0;
    const log = await mac.services.cloudAccount.accessLog();
    expect(log.items.map((i) => i.action)).toEqual(['vault.release']);
    expect(asked).toEqual(['GET /brain/access-log']);
  });

  it('the computer on demand: Open desktop starts it, waits for it and opens its VNC link as a computer’s', async () => {
    const acc = mac.services.cloudAccount;
    expect((await acc.sandbox()).phase).toBe('none');
    asked.length = 0;
    const link = await acc.desktopLink();
    expect(link.websocketUrl).toBe('wss://sbx.test/websockify?a37_token=t');
    expect(asked.filter((a) => a === 'POST /brain/sandbox/start')).toHaveLength(1);
    // links are few an hour: one to learn it isn't ready, one once it is
    expect(asked.filter((a) => a === 'POST /brain/sandbox/screen')).toHaveLength(2);
    expect((await acc.sandbox()).phase).toBe('ready');
  }, 15_000);

  it('one that can’t start: Open desktop refuses with the status error’s own words, asked to start once', async () => {
    st.sandboxError = 'Your files didn’t load. They’re still saved. Try again.';
    asked.length = 0;
    await expect(mac.services.cloudAccount.desktopLink()).rejects.toMatchObject({ code: 'unavailable', message: st.sandboxError });
    expect(asked).toEqual(['POST /brain/sandbox/screen', 'POST /brain/sandbox/start']);
    st.sandboxError = '';
  });

  it('a refused ticket keeps the backend’s code and words', async () => {
    st.ticket = 403;
    await expect(mac.services.cloudAccount.brainWireTicket()).rejects.toMatchObject({ code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' });
    st.ticket = 200;
  });

  it('the account’s brain off again: no gateway in the view, nothing followed', async () => {
    st.brain = false;
    st.wire = 403;
    const v = await mac.services.cloudAccount.refresh();
    expect(v.brain).toBeUndefined();
    expect(v.brainWire).toBeUndefined();
    expect(mac.services.cloudAccount.brain.on).toBe(false);
    expect(mac.services.cloudAccount.link.on).toBe(false);
    // no computer on demand without the brain's gateway
    await expect(mac.services.cloudAccount.sandbox()).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('a shared plan’s brain, the person’s own off: its ticket, files and computer name its account, and this core listens to it', async () => {
    const acc = mac.services.cloudAccount;
    st.shared = true;
    ticketsFor.length = 0;
    asked.length = 0;
    const v = await acc.refresh();
    expect(v.brain).toBeUndefined();
    expect(v.teams).toMatchObject([{ team: { id: 'acc_sam' }, paired: false, brain: true }]);
    // the link for its notices; the menu bar's own bots stay the person's
    await until(() => ticketsFor.length > 0);
    expect(ticketsFor[0]).toEqual({ account: 'acc_sam' });
    expect(acc.link.on).toBe(false);
    expect((await acc.brainWireTicket('acc_sam')).url).toBe('wss://cloud.test/v1/brain/gw/ws?ticket=bt1.x.y');
    await acc.brainWireFetch('/files/f_1?download=1', { account: 'acc_sam' });
    expect(asked).toContain('GET /brain/gw/files/f_1?download=1&account=acc_sam');
    await acc.sandbox('acc_sam');
    expect(asked).toContain('GET /brain/sandbox?account=acc_sam');
    await expect(acc.sandbox('acc_other')).rejects.toMatchObject({ code: 'unavailable' });
    // their own AI plans run their bots there too: connected as themselves, with no account named
    asked.length = 0;
    expect((await acc.brain.plans()).plans).toEqual([]);
    expect(asked).toEqual(['GET /plans']);
    st.shared = false;
    expect((await acc.refresh()).teams ?? []).toEqual([]);
    expect(() => acc.brain.plans()).toThrow();
    await expect(acc.sandbox('acc_sam')).rejects.toMatchObject({ code: 'unavailable' });
  });
});
