/** `CloudApi.overview`: one request where the backend has `/v1/overview`; the parts, once it said 404, for an older one. */
import { describe, expect, it } from 'vitest';
import { CloudApi } from './cloudApi';

const account = { id: 'acc_1', email: 'you@example.com', createdAt: 1, signupsOpen: true, emailVerified: true, teams: [{ id: 'team_1', name: 'Acme', role: 'admin', members: 1 }] };
const computer = { state: 'running', noticeSeq: 0 };
const team = { id: 'team_1', name: 'Acme', role: 'admin', members: 1, used: 1, minMembers: 2, maxMembers: 5, people: [], canManage: true };

function backend(withOverview: boolean) {
  const paths: string[] = [];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const fetch = (async (input: string | URL | Request) => {
    const path = new URL(String(input)).pathname.replace(/^\/v1/, '');
    paths.push(path);
    if (path === '/overview') return withOverview ? json(200, { account, computer, teams: [{ team, computer }] }) : json(404, { error: { code: 'not_found', message: 'No such route.' } });
    if (path === '/account') return json(200, account);
    if (path === '/computer' || path === '/teams/team_1/computer') return json(200, computer);
    if (path === '/teams/team_1') return json(200, team);
    return json(404, { error: { code: 'not_found', message: 'No such route.' } });
  }) as typeof globalThis.fetch;
  return { paths, api: new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch }) };
}

describe('CloudApi.overview', () => {
  it('is one request on a backend that has it', async () => {
    const b = backend(true);
    expect(await b.api.overview()).toMatchObject({ account: { email: 'you@example.com' }, computer: { state: 'running' }, teams: [{ team: { name: 'Acme' }, computer: { state: 'running' } }] });
    expect(b.paths).toEqual(['/overview']);
  });

  it('reads the parts from an older backend, and stops asking for /overview', async () => {
    const b = backend(false);
    const o = await b.api.overview();
    expect(o).toMatchObject({ account: { email: 'you@example.com' }, teams: [{ team: { name: 'Acme' } }] });
    expect(o.failedTeams).toBeUndefined();
    b.paths.length = 0;
    await b.api.overview();
    expect(b.paths.sort()).toEqual(['/account', '/computer', '/teams/team_1', '/teams/team_1/computer']);
  });
});

describe('CloudApi: one of the person’s computers by its id', () => {
  const computerAnswer = { state: 'running', noticeSeq: 0 };
  const workspace = { id: 'computer_2', name: 'Work', kind: 'cloud', status: 'active', plan: 'pro', interval: 'monthly', computer: computerAnswer };
  function recorder() {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v1/, '') + url.search;
      calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (path === '/overview') return json({ account, computer, teams: [], computers: [workspace, { id: 'srv_1', name: 'Rack', kind: 'server', room: 'r' }] });
      if (path === '/computers' || path.endsWith('/billing/checkout')) return json({ checkoutUrl: 'https://pay.example.com/x', sessionId: 'cks_1' });
      if (path === '/computers/computer_2' || path.endsWith('/rename')) return json(workspace);
      if (path.endsWith('/billing/portal')) return json({ url: 'https://pay.example.com/portal', expiresAt: 1 });
      if (path.endsWith('/billing/change-plan/cancel')) return json({ ok: true });
      if (path.endsWith('/devices')) return json({ devices: [], max: 3 });
      if (path.includes('/notices')) return json({ seq: 0, items: [] });
      return json(computerAnswer);
    }) as typeof globalThis.fetch;
    return { calls, api: new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch }) };
  }

  it('asks /computers/:id/... for it, and the person’s own and a team’s as before', async () => {
    const r = recorder();
    const on = { computer: 'computer_2' };
    await r.api.computer(on); await r.api.start(on); await r.api.pairedDevices(on); await r.api.notices(4, on); await r.api.portal(on); await r.api.cancelPlanChange(on);
    await r.api.computer(); await r.api.start(); await r.api.portal();
    await r.api.computer('team_1'); await r.api.start('team_1'); await r.api.portal({ team: 'team_1' });
    expect(r.calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'GET /computers/computer_2/computer', 'POST /computers/computer_2/start', 'GET /computers/computer_2/devices', 'GET /computers/computer_2/notices?after=4', 'POST /computers/computer_2/billing/portal', 'POST /computers/computer_2/billing/change-plan/cancel',
      'GET /computer', 'POST /computer/start', 'POST /billing/portal',
      'GET /teams/team_1/computer', 'POST /teams/team_1/computer/start', 'POST /teams/team_1/billing/portal',
    ]);
  });

  it('keeps a plan set to end: the person’s own, one more computer’s, a team’s', async () => {
    const calls: string[] = [];
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method} ${new URL(String(input)).pathname}`);
      return new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    const api = new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch });
    for (const on of [undefined, { computer: 'computer_2' }, 'team_1']) expect(await api.keepPlan(on)).toEqual({ ok: true });
    expect(calls).toEqual(['POST /v1/billing/keep-plan', 'POST /v1/computers/computer_2/billing/keep-plan', 'POST /v1/teams/team_1/billing/keep-plan']);
  });

  it('buys one more, reads it and renames it', async () => {
    const r = recorder();
    expect(await r.api.addComputer({ plan: 'pro', interval: 'monthly', name: 'Work' })).toEqual({ checkoutUrl: 'https://pay.example.com/x', sessionId: 'cks_1' });
    expect(await r.api.workspace('computer_2')).toEqual(workspace);
    expect(await r.api.renameComputer('computer_2', 'Studio')).toEqual(workspace);
    expect(r.calls).toEqual([
      { method: 'POST', path: '/computers', body: { plan: 'pro', interval: 'monthly', name: 'Work' } },
      { method: 'GET', path: '/computers/computer_2', body: undefined },
      { method: 'POST', path: '/computers/computer_2/rename', body: { name: 'Studio' } },
    ]);
  });

  it('the overview carries the list, with a kind this app doesn’t know left as a bare entry', async () => {
    const o = await recorder().api.overview();
    expect(o.computers).toEqual([workspace, { id: 'srv_1', name: 'Rack', kind: 'server' }]);
  });
});

describe('CloudApi: a person’s own servers', () => {
  const specs = { cpu: 4, memoryMb: 7964, diskGb: 160, os: 'Ubuntu 24.04' };
  const claim = { id: 'clm_1', code: 'K7QM-9TDW-X2PH', expiresAt: 9, command: 'curl -fsSL https://account.example.com/server | sh -s -- K7QM-9TDW-X2PH' };
  const found = { state: 'found', server: { id: 'srv_1', hostName: 'rack-1', specs, check: '4821' } };
  const server = { id: 'srv_1', name: 'Rack', kind: 'server', status: 'active', computer: { state: 'running', noticeSeq: 0 }, server: { hostName: 'rack-1', specs, online: true, lastSeenAt: 5, version: '2026.1210.1' } };
  const grant = { grant: 'g1.payload.signature', room: 'abcdefghijklmnopqrstuvwxyz', key: 'k', hostName: 'rack-1', role: 'owner', expiresAt: 9 };
  function recorder(refuse?: { status: number; code: string }) {
    const calls: { method: string; path: string; body: unknown }[] = [];
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const path = url.pathname.replace(/^\/v1/, '') + url.search;
      calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (refuse) return json({ error: { code: refuse.code, message: 'No.' } }, refuse.status);
      if (path === '/overview') return json({ account, computer, teams: [], computers: [server], servers: { slots: 2, used: 1 } });
      if (path === '/servers/claims') return json(claim);
      if (path === '/servers/claims/clm_1') return json(found);
      if (path.endsWith('/confirm')) return json(server);
      if (path.endsWith('/grant')) return json(grant);
      return json({ ok: true });
    }) as typeof globalThis.fetch;
    return { calls, api: new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch }) };
  }

  it('asks for a code, reads how the claim stands, confirms it under a name, or calls it off', async () => {
    const r = recorder();
    expect(await r.api.serverClaim()).toEqual(claim);
    expect(await r.api.serverClaimStatus('clm_1')).toEqual(found);
    expect(await r.api.serverClaimConfirm('clm_1', 'Rack')).toEqual(server);
    expect(await r.api.serverClaimCancel('clm_1')).toEqual({ ok: true });
    expect(r.calls).toEqual([
      { method: 'POST', path: '/servers/claims', body: {} },
      { method: 'GET', path: '/servers/claims/clm_1', body: undefined },
      { method: 'POST', path: '/servers/claims/clm_1/confirm', body: { name: 'Rack' } },
      { method: 'POST', path: '/servers/claims/clm_1/cancel', body: {} },
    ]);
  });

  it('gets a pairing grant for this device, naming the id it pairs as, and removes a server', async () => {
    const r = recorder();
    const device = { name: 'Ada’s Mac', platform: 'macos' as const };
    expect(await r.api.serverGrant('srv_1', device, 'dev_1')).toEqual(grant);
    await r.api.serverGrant('srv_1', device, 'dev_1', 'full');
    expect(await r.api.serverRemove('srv_1')).toEqual({ ok: true });
    expect(r.calls).toEqual([
      { method: 'POST', path: '/servers/srv_1/grant', body: { device, identity: 'dev_1' } },
      { method: 'POST', path: '/servers/srv_1/grant', body: { device, identity: 'dev_1', role: 'full' } },
      { method: 'POST', path: '/servers/srv_1/remove', body: {} },
    ]);
  });

  it('an id is one path segment, whatever is in it', async () => {
    const r = recorder();
    await r.api.serverClaimCancel('a/b?c');
    await r.api.serverRemove('../x');
    expect(r.calls.map((c) => c.path)).toEqual(['/servers/claims/a%2Fb%3Fc/cancel', '/servers/..%2Fx/remove']);
  });

  it('the overview carries a server with its own part, and the places the plans include', async () => {
    const o = await recorder().api.overview();
    expect(o.computers).toEqual([server]);
    expect(o.servers).toEqual({ slots: 2, used: 1 });
  });

  it('a refusal comes back with the backend’s own code, none of them new', async () => {
    for (const [status, code] of [[409, 'no_subscription'], [409, 'plan_limit'], [403, 'suspended'], [429, 'rate_limited']] as const) {
      await expect(recorder({ status, code }).api.serverClaim()).rejects.toMatchObject({ name: 'CloudApiError', code, status });
    }
    await expect(recorder({ status: 409, code: 'on_hold' }).api.serverGrant('srv_1', { name: 'Mac', platform: 'macos' }, 'dev_1')).rejects.toMatchObject({ code: 'on_hold', isState: true });
    await expect(recorder({ status: 409, code: 'not_ready' }).api.serverGrant('srv_1', { name: 'Mac', platform: 'macos' }, 'dev_1')).rejects.toMatchObject({ code: 'not_ready', isState: true });
    await expect(recorder({ status: 404, code: 'not_found' }).api.serverClaimStatus('clm_9')).rejects.toMatchObject({ code: 'not_found', status: 404 });
    await expect(recorder({ status: 409, code: 'conflict' }).api.serverClaimConfirm('clm_1', 'Rack')).rejects.toMatchObject({ code: 'conflict' });
  });

  it('without words of its own a failure is said plainly: no status number, nothing of the browser’s', async () => {
    const api = (fetch: () => Promise<Response>) => new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch: fetch as typeof globalThis.fetch });
    await expect(api(async () => new Response('<h1>Bad gateway</h1>', { status: 503 })).serverClaim()).rejects.toMatchObject({ code: 'bad_answer', status: 503, message: 'AppuBot isn’t answering right now. Try again in a moment.' });
    await expect(api(async () => { throw new TypeError('Failed to fetch'); }).serverClaim()).rejects.toMatchObject({ code: 'network', status: 0, message: 'Couldn’t reach AppuBot. Check your connection and try again.' });
  });

  it('an answer in another shape is a bad answer, not a server', async () => {
    const fetch = (async () => new Response(JSON.stringify({ state: 'somewhere' }), { status: 200 })) as typeof globalThis.fetch;
    const api = new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch });
    await expect(api.serverClaimStatus('clm_1')).rejects.toMatchObject({ code: 'bad_answer' });
    await expect(api.serverGrant('srv_1', { name: 'Mac', platform: 'macos' }, 'dev_1')).rejects.toMatchObject({ code: 'bad_answer' });
  });
});

describe('CloudApi: a refusal this app has no word for', () => {
  it('keeps the backend’s code and message', async () => {
    const fetch = (async () => new Response(JSON.stringify({ error: { code: 'plan_required', message: 'AI plans come with a paid plan.' } }), { status: 403, headers: { 'content-type': 'application/json' } })) as typeof globalThis.fetch;
    await expect(new CloudApi({ baseUrl: 'https://cloud.test', token: 'cs_x', fetch }).session()).rejects.toMatchObject({ code: 'plan_required', message: 'AI plans come with a paid plan.', status: 403 });
  });
});
