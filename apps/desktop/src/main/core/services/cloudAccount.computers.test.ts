/**
 * More computers of the person's own on the Mac's AppuBot Cloud account. The fake backend sells none, so a small
 * stand-in for the backend's `/v1/computers` routes sits before it here: it lists them in the overview when asked
 * to, and answers a computer's own calls as the person's first one's are answered. Pinned: while the account lists
 * none, the view has none and nothing asks the backend about one; once it does, each lists with whether this Mac is
 * paired to it (a kind this app doesn't know stays out of every list), and every computer and billing call about one
 * goes to its own routes, with its pairing and notice mark kept under its id beside what was saved before.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CloudNotice, CloudWorkspace } from '@appubot/protocol';
import { extraComputers, workingClouds } from '@appubot/chat-core';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { buildHandlers, checkRole } from '../handlers';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { CloudFakeBackend } from './cloudFake';

const PLATFORM = process.platform === 'darwin' ? 'macos' : process.platform === 'win32' ? 'windows' : 'linux';
const OWNER = { role: 'owner' as const, deviceId: 'desktop' };

let mac: Core;
let cloud: Core;
let root: string;
let fake: CloudFakeBackend;
const opened: string[] = [];
const notified: { title: string; body: string; click?: () => void }[] = [];
const openedChats: unknown[] = [];

/** what the stand-in backend holds: whether it lists more computers at all, which, and the most it lets a person hold */
const extras: { on: boolean; list: CloudWorkspace[]; max: number; notices: Record<string, CloudNotice[]>; firstName?: string } = { on: false, list: [], max: 5, notices: {} };
/** every request about `/v1/computers`, newest last */
const asked: { method: string; path: string; body?: unknown }[] = [];
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const refuse = (status: number, code: string, message: string): Response => json(status, { error: { code, message } });

const workspace = (id: string, name: string, o: { state?: 'asleep' | 'provisioning'; kind?: string } = {}): CloudWorkspace => ({
  id, name, kind: o.kind ?? 'cloud', status: 'active', plan: 'starter', interval: 'monthly', region: 'us',
  subscription: { status: 'active', plan: 'starter', interval: 'monthly', periodStart: Date.now() - 86_400_000, periodEnd: Date.now() + 29 * 86_400_000, cancelAtPeriodEnd: false },
  computer: o.state === 'provisioning' ? { state: 'provisioning', noticeSeq: 0 } : {
    state: 'asleep', noticeSeq: 0,
    computer: { id: `cmp_${id}`, region: 'us', publicUrl: `http://127.0.0.1:${cloud.gateway.port}`, hostName: name, recentWakes: [] },
  },
});

const backend: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const method = (init?.method ?? 'GET').toUpperCase();
  const path = url.pathname.replace(/^\/v1/, '');
  if (path === '/overview' && method === 'GET') {
    const r = await fake.fetch(input, init);
    if (!r.ok || !extras.on) return r;
    const o = await r.json() as { computer: { computer?: { hostName: string } } };
    // a renamed first computer goes by its name from then on
    if (extras.firstName && o.computer.computer) o.computer.computer.hostName = extras.firstName;
    return json(200, { ...o, computers: extras.list });
  }
  if (path !== '/computers' && !path.startsWith('/computers/')) return fake.fetch(input, init);
  const body: unknown = init?.body ? JSON.parse(String(init.body)) : undefined;
  asked.push({ method, path, ...(body !== undefined ? { body } : {}) });
  if (!extras.on) return refuse(404, 'not_found', 'Not found.');
  if (path === '/computers' && method === 'POST') {
    if (extras.list.filter((c) => c.kind === 'cloud').length >= extras.max) return refuse(409, 'plan_limit', 'You hold the most computers an account can have.');
    const b = body as { plan: string; interval: string; name?: string };
    const id = `ws_${extras.list.length + 1}`;
    extras.list.push({ ...workspace(id, b.name ?? `Computer ${extras.list.length + 2}`, { state: 'provisioning' }), plan: b.plan as 'pro', interval: b.interval as 'yearly' });
    return json(200, { checkoutUrl: `https://cloud.test/checkout/${id}`, sessionId: `cks_${id}` });
  }
  const m = /^\/computers\/([^/]+)(\/.*)?$/.exec(path)!;
  const id = decodeURIComponent(m[1]!);
  const rest = m[2] ?? '';
  const mine = extras.list.find((c) => c.id === id);
  if (!mine && id !== 'acc_fake') return refuse(404, 'not_found', 'Not found.');
  if (rest === '/rename' && method === 'POST') {
    const name = (body as { name: string }).name;
    if (mine) { mine.name = name; return json(200, mine); }
    extras.firstName = name;
    return json(200, { id, name, kind: 'cloud' });
  }
  if (!mine) return refuse(404, 'not_found', 'Not found.');
  if (rest === '' && method === 'GET') return json(200, mine);
  if (rest === '/computer' && method === 'GET') return json(200, mine.computer);
  if (rest === '/notices') {
    const after = Number(url.searchParams.get('after') ?? 0) || 0;
    return json(200, { seq: mine.computer!.noticeSeq, items: (extras.notices[id] ?? []).filter((n) => n.seq > after) });
  }
  if (rest === '/devices' && method === 'GET') return json(200, { devices: [], max: 10 });
  if (rest === '/devices/remove' && method === 'POST') return json(200, { devices: [], max: 10 });
  // every other call about it is answered as the same call about the person's first computer
  url.pathname = `/v1${rest.startsWith('/billing/') ? rest : `/computer${rest}`}`;
  return fake.fetch(url, init);
};

const base = (dir: string, extra: Partial<CoreDeps>): CoreDeps => ({
  paths: { dataDir: join(dir, 'data'), botsRoot: join(dir, 'bots'), filesDir: join(dir, 'data', 'files'), logsDir: join(dir, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
  runtime: (hooks) => new FakeRuntime(hooks),
  openExternal: (url) => { opened.push(url); }, openTerminal: () => undefined,
  nativeNotify: async (title: string, body: string, click?: () => void) => { notified.push({ title, body, click }); return { shown: true }; },
  openChat: (to) => { openedChats.push(to); },
  version: '0.0.0-test', hostName: 'Sarthak’s Mac', log: silentLogger, validate: true, port: 0, quiet: true,
  computerBackends: () => [], helperTransport: () => null,
  ...extra,
});
const saved = (): { cloud?: unknown; noticeSeq?: number; teams?: unknown; computers?: Record<string, { cloud?: Record<string, unknown>; noticeSeq?: number }> } =>
  JSON.parse(readFileSync(join(root, 'mac', 'data', 'cloud-account.json'), 'utf8'));

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-cloud-computers-'));
  cloud = createCore(base(join(root, 'cloud'), { hostName: 'Work box', cloud: { publicUrl: '', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 } }));
  await cloud.start();
  cloud.ctx.deps.cloud!.publicUrl = `http://127.0.0.1:${cloud.gateway.port}`;
  fake = new CloudFakeBackend({
    state: 'running',
    pairing: async () => {
      const info = await cloud.services.devices.startPairing(120, { role: 'owner' });
      return { code: info.code, key: cloud.services.connect.key(), hosts: ['127.0.0.1'], port: cloud.gateway.port, hostName: 'Work box', publicUrl: `http://127.0.0.1:${cloud.gateway.port}`, expiresAt: info.expiresAt };
    },
    publicUrl: () => `http://127.0.0.1:${cloud.gateway.port}`,
  });
  mac = createCore(base(join(root, 'mac'), { cloudBackendUrl: 'https://cloud.test/', cloudFetch: backend, windowHidden: () => true }));
  await mac.start();
  const acc = mac.services.cloudAccount;
  const { state } = await acc.startSignIn();
  await acc.finishSignIn({ code: 'the-code', state });
});

afterAll(async () => {
  await mac.stop();
  await cloud.stop();
  fake.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('more computers of the person’s own on the cloud account', () => {
  it('while the account lists none: the view has none, and nothing asks the backend about one', async () => {
    const acc = mac.services.cloudAccount;
    const v = await acc.refresh();
    expect(v.computer).toMatchObject({ state: 'running' });
    expect('computers' in JSON.parse(JSON.stringify(v))).toBe(false);
    expect(extraComputers(v)).toEqual([]);
    expect(workingClouds(v)).toEqual([{}]);
    const h = buildHandlers(mac.ctx);
    // every way to one refuses here, before the backend hears of it
    await expect(h['cloudAccount.addComputer']({ plan: 'starter', interval: 'monthly' }, OWNER)).rejects.toMatchObject({ code: 'not_found' });
    await expect(h['cloudAccount.renameComputer']({ computer: 'acc_fake', name: 'Work box' }, OWNER)).rejects.toMatchObject({ code: 'not_found' });
    await expect(h['cloudAccount.renameComputer']({ computer: 'ws_1', name: 'Work box' }, OWNER)).rejects.toMatchObject({ code: 'not_found' });
    const calls: (() => unknown)[] = [
      () => h['cloudAccount.portal']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.previewPlanChange']({ computer: 'ws_1', plan: 'pro', interval: 'monthly' }, OWNER),
      () => h['cloudAccount.changePlan']({ computer: 'ws_1', plan: 'pro', interval: 'monthly' }, OWNER),
      () => h['cloudAccount.cancelPlanChange']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.pair']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.devices']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.removeDevice']({ computer: 'ws_1', id: 'dev_1' }, OWNER),
      () => h['cloudAccount.desktopLink']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.start']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.notices']({ computer: 'ws_1', after: 0 }, OWNER),
      () => h['cloudAccount.accessLog']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.exportStart']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.backups']({ computer: 'ws_1' }, OWNER),
      () => h['cloudAccount.repair']({ computer: 'ws_1', kind: 'update' }, OWNER),
    ];
    for (const call of calls) await expect((async () => call())()).rejects.toMatchObject({ code: 'not_found' });
    expect(await h['cloudAccount.connection']({ computer: 'ws_1' }, OWNER)).toBeNull();
    await acc.poll();
    expect(asked).toEqual([]);
    expect(fake.requests.some((r) => r.path.startsWith('/computers'))).toBe(false);
    // the person's first computer is asked about as it always was
    expect((await h['cloudAccount.portal']({}, OWNER)).url).toContain('portal');
    expect(saved().computers).toBeUndefined();
  });

  it('lists them once the account does, each with whether this Mac is paired to it; a kind it doesn’t know stays out', async () => {
    const acc = mac.services.cloudAccount;
    extras.on = true;
    extras.list = [workspace('ws_1', 'Work box'), { id: 'srv_1', name: 'Home server', kind: 'server' }];
    const v = await acc.refresh();
    expect(v.computers?.map((c) => [c.id, c.name, c.kind, c.paired])).toEqual([['ws_1', 'Work box', 'cloud', false], ['srv_1', 'Home server', 'server', false]]);
    expect(extraComputers(v).map((c) => c.id)).toEqual(['ws_1']);
    expect(workingClouds(v)).toEqual([{}, { team: 'c:ws_1' }]);
    // reading the list asked about none of them one by one
    expect(asked).toEqual([]);
    // an account that lists none yet, where they are sold
    extras.list = [];
    expect((await acc.refresh()).computers).toEqual([]);
    extras.list = [workspace('ws_1', 'Work box')];
    await acc.refresh();
  });

  it('adds one through its own checkout, never the first plan’s; the backend’s refusal at the most is passed on', async () => {
    const h = buildHandlers(mac.ctx);
    opened.length = 0;
    const r = await h['cloudAccount.addComputer']({ plan: 'pro', interval: 'yearly' }, OWNER);
    expect(r).toEqual({ checkoutUrl: 'https://cloud.test/checkout/ws_2', sessionId: 'cks_ws_2' });
    expect(asked.at(-1)).toEqual({ method: 'POST', path: '/computers', body: { plan: 'pro', interval: 'yearly' } });
    expect(fake.requests.some((x) => x.path === '/billing/checkout')).toBe(false);
    expect(opened).toEqual(['https://cloud.test/checkout/ws_2']);
    // the checkout came back: it is listed while it is being set up
    const v = await mac.services.cloudAccount.afterCheckout();
    expect(v.computers?.map((c) => [c.id, c.plan, c.computer?.state])).toEqual([['ws_1', 'starter', 'asleep'], ['ws_2', 'pro', 'provisioning']]);
    extras.max = 2;
    await expect(h['cloudAccount.addComputer']({ plan: 'starter', interval: 'monthly' }, OWNER)).rejects.toMatchObject({ code: 'plan_limit' });
    extras.max = 5;
    extras.list = extras.list.slice(0, 1);
    await mac.services.cloudAccount.refresh();
  });

  it('renames one by its id and the first by the account’s; the view follows', async () => {
    const h = buildHandlers(mac.ctx);
    // the Mac's alone, as every account call is: a paired phone may not ask
    expect(() => checkRole('cloudAccount.renameComputer', {}, { role: 'full', deviceId: 'd' })).toThrow(/not allowed/);
    expect(() => checkRole('cloudAccount.addComputer', {}, { role: 'full', deviceId: 'd' })).toThrow(/not allowed/);
    expect(await h['cloudAccount.renameComputer']({ computer: 'ws_1', name: 'Research' }, OWNER)).toMatchObject({ id: 'ws_1', name: 'Research' });
    expect(asked.at(-1)).toEqual({ method: 'POST', path: '/computers/ws_1/rename', body: { name: 'Research' } });
    expect((await mac.services.cloudAccount.status()).computers?.[0]?.name).toBe('Research');
    expect(await h['cloudAccount.renameComputer']({ computer: 'acc_fake', name: 'Home' }, OWNER)).toMatchObject({ id: 'acc_fake', name: 'Home' });
    expect(asked.at(-1)).toEqual({ method: 'POST', path: '/computers/acc_fake/rename', body: { name: 'Home' } });
    expect((await mac.services.cloudAccount.status()).computer?.computer?.hostName).toBe('Home');
    await expect(h['cloudAccount.renameComputer']({ computer: 'ws_gone', name: 'x' }, OWNER)).rejects.toMatchObject({ code: 'not_found' });
    expect(asked.at(-1)?.path).toBe('/computers/acc_fake/rename');
  });

  it('asks about one on its own routes: its billing, its plan, its devices, waking it, its screen, its log, its copies', async () => {
    const h = buildHandlers(mac.ctx);
    const from = asked.length;
    const on = { computer: 'ws_1' };
    expect((await h['cloudAccount.portal'](on, OWNER)).url).toContain('portal');
    expect(await h['cloudAccount.previewPlanChange']({ ...on, plan: 'starter', interval: 'monthly' }, OWNER)).toMatchObject({ kind: 'downgrade' });
    expect(await h['cloudAccount.changePlan']({ ...on, plan: 'starter', interval: 'monthly' }, OWNER)).toMatchObject({ kind: 'downgrade', when: 'scheduled' });
    expect(await h['cloudAccount.cancelPlanChange'](on, OWNER)).toEqual({ ok: true });
    expect(await h['cloudAccount.start'](on, OWNER)).toMatchObject({ state: 'running' });
    expect((await h['cloudAccount.desktopLink'](on, OWNER)).websocketUrl).toContain('/websockify');
    expect((await h['cloudAccount.accessLog'](on, OWNER)).items.length).toBeGreaterThan(0);
    expect((await h['cloudAccount.backups'](on, OWNER)).backups.length).toBeGreaterThan(0);
    expect(await h['cloudAccount.repair']({ ...on, kind: 'update' }, OWNER)).toMatchObject({ repair: { kind: 'update' } });
    expect(await h['cloudAccount.exportStart'](on, OWNER)).toMatchObject({ state: 'running' });
    expect(await h['cloudAccount.notices']({ ...on, after: 0 }, OWNER)).toEqual({ seq: 0, items: [] });
    expect(asked.slice(from).map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /computers/ws_1/billing/portal',
      'POST /computers/ws_1/billing/change-plan/preview',
      'POST /computers/ws_1/billing/change-plan',
      'POST /computers/ws_1/billing/change-plan/cancel',
      'POST /computers/ws_1/start',
      'POST /computers/ws_1/desktop',
      'GET /computers/ws_1/access-log',
      'GET /computers/ws_1/backups',
      'POST /computers/ws_1/repair',
      'GET /computers/ws_1/computer',
      'POST /computers/ws_1/export-start',
      'GET /computers/ws_1/notices',
    ]);
    // what a call read of it lands on its own entry, never on the person's first computer
    expect((await mac.services.cloudAccount.status()).computers?.[0]?.computer?.state).toBe('running');
    // one the account doesn't list is refused here
    await expect(h['cloudAccount.portal']({ computer: 'ws_other' }, OWNER)).rejects.toMatchObject({ code: 'not_found' });
    expect(asked.at(-1)?.path).toBe('/computers/ws_1/notices');
  });

  it('pairs with one as its owner, keeping the pairing under the computer’s id beside what was saved before', async () => {
    const acc = mac.services.cloudAccount;
    const h = buildHandlers(mac.ctx);
    expect(await h['cloudAccount.connection']({ computer: 'ws_1' }, OWNER)).toBeNull();
    const r = await h['cloudAccount.pair']({ computer: 'ws_1' }, OWNER);
    expect(asked.find((x) => x.path === '/computers/ws_1/pair')?.body).toMatchObject({ device: { platform: PLATFORM }, role: 'owner' });
    expect(await h['cloudAccount.connection']({ computer: 'ws_1' }, OWNER)).toMatchObject({ computer: 'ws_1', deviceId: r.deviceId, role: 'owner' });
    expect((await h['cloudAccount.connection']({ computer: 'ws_1' }, OWNER))?.team).toBeUndefined();
    // the person's first computer isn't paired by it, and a team's place is untouched
    expect(acc.connection()).toBeNull();
    const v = await acc.status();
    expect(v.computers?.[0]?.paired).toBe(true);
    expect(v.paired).toBe(false);
    const file = saved();
    expect(file.computers?.ws_1?.cloud).toMatchObject({ computer: 'ws_1', role: 'owner', deviceId: r.deviceId });
    expect(file.cloud).toBeUndefined();
    expect(file.teams).toBeUndefined();
    expect((await h['cloudAccount.devices']({ computer: 'ws_1' }, OWNER)).devices).toEqual([]);
    expect(asked.at(-1)).toMatchObject({ method: 'GET', path: '/computers/ws_1/devices' });
    await h['cloudAccount.removeDevice']({ computer: 'ws_1', id: 'dev_old' }, OWNER);
    expect(asked.at(-1)).toEqual({ method: 'POST', path: '/computers/ws_1/devices/remove', body: { id: 'dev_old' } });
    // its saved copy and its pages are kept under its own key
    await h['cloudAccount.cacheSet']({ computer: 'ws_1', data: '{"v":1}' }, OWNER);
    expect(await h['cloudAccount.cacheGet']({ computer: 'ws_1' }, OWNER)).toMatchObject({ data: '{"v":1}' });
    expect((await h['cloudAccount.cacheGet']({}, OWNER))?.data ?? null).toBeNull();
    expect((await h['cloudAccount.cacheGet']({ team: 'ws_1' }, OWNER))?.data ?? null).toBeNull();
  });

  it('raises its notices under its name once paired, with a click that opens that computer, and keeps its own mark', async () => {
    const acc = mac.services.cloudAccount;
    notified.length = 0;
    openedChats.length = 0;
    extras.notices.ws_1 = [{ seq: 1, at: Date.now(), bot: 'Ada', kind: 'done', threadId: 'thr_1' }, { seq: 2, at: Date.now(), bot: 'Ada', kind: 'needs-you', threadId: 'thr_2' }];
    extras.list[0]!.computer!.noticeSeq = 2;
    await acc.poll();
    expect(notified.map((n) => [n.title, n.body])).toEqual([['Ada finished · Research', 'On Research'], ['Ada needs you · Research', 'On Research']]);
    notified.at(-1)!.click?.();
    expect(openedChats).toEqual([{ computer: 'cloud:c:ws_1', threadId: 'thr_2' }]);
    expect(asked.at(-1)).toMatchObject({ method: 'GET', path: '/computers/ws_1/notices' });
    expect(saved().computers?.ws_1?.noticeSeq).toBe(2);
    await acc.poll();
    expect(notified).toHaveLength(2);
  });

  it('forgets the pairing of one the account lists no more, and nothing else', async () => {
    const acc = mac.services.cloudAccount;
    extras.list = [];
    const v = await acc.refresh();
    expect(v.computers).toEqual([]);
    expect(acc.connection('c:ws_1')).toBeNull();
    expect(saved().computers).toEqual({});
    expect(v.computer).toMatchObject({ state: 'running' });
  });
});
