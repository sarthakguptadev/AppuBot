/**
 * A person's own servers in the desktop app, all of it behind the account's `servers`: with it, each server joins the
 * rail after the cloud computers (key `server:<id>`, slot `s:<id>`), Add a computer gains Your own server, Billing a
 * Servers section and Settings › Account a row per server; without it (production today) every one of those screens is
 * drawn as on main, an entry of kind server in the read included.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView, CloudServerClaim } from '@appubot/protocol';

const switchComputer = vi.fn(async () => {});
vi.mock('./cloudClient', async (orig) => ({ ...(await orig<object>()), switchComputer: (...a: unknown[]) => switchComputer(...(a as [])) }));

// server rendering reads a zustand store's initial state, so the screens read this one instead
const cloudState: { view: unknown; supported: boolean; loading: boolean; loaded: boolean; busy: Record<string, true>; addRefusedAt: number | null } = { view: null, supported: true, loading: false, loaded: true, busy: {}, addRefusedAt: null };
const calls = vi.hoisted(() => ({ claimServer: vi.fn(), serverClaimStatus: vi.fn(), confirmServer: vi.fn(), cancelServerClaim: vi.fn(), removeServer: vi.fn() }));
vi.mock('./cloudAccount', async (orig) => {
  const real = await orig<typeof import('./cloudAccount')>();
  const useCloud = Object.assign(<T,>(sel: (s: typeof cloudState) => T): T => sel(cloudState), {
    getState: () => cloudState, setState: (p: Partial<typeof cloudState>) => Object.assign(cloudState, p), subscribe: () => () => {},
  });
  return { ...real, useCloud, ...calls };
});

type Mock = import('../../dev/mockCloud').MockServer;
const SPECS = { cpu: 4, memoryMb: 8192, diskGb: 80, os: 'Ubuntu 24.04' };
/** the mock account with these servers listed (`servers` set: the account offers them; `off`: listed, but not offered) */
const withServers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], list: Partial<Mock>[], o: { slots?: number; off?: boolean } = {}): Promise<CloudAccountView> => {
  vi.resetModules();
  const m = await import('../../dev/mockCloud');
  const v = m.mockCloudView(state);
  const servers = list.map((x, i) => m.mockServerView({ id: `srv_${i + 1}`, name: `Server ${i + 1}`, hostName: `host-${i + 1}`, state: 'online', paired: true, specs: SPECS, ...x }));
  return { ...v, computers: [...(v.computers ?? []), ...servers], ...(o.off ? {} : { servers: { slots: o.slots ?? 2, used: servers.length } }) };
};
const base = { supported: true, team: undefined, macName: 'Test Mac', listsMac: true } as const;

describe('the rail', async () => {
  const { computerList, pickComputer } = await import('./computers');
  beforeEach(() => switchComputer.mockClear());

  it('lists each server after the person\'s cloud computers and before a team\'s, by its key, slot and name', async () => {
    const view = await withServers('personal-team', [{ name: 'Hetzner box' }, { name: 'Home server', state: 'paused' }, { name: 'Attic', state: 'offline' }]);
    const { computers } = computerList({ ...base, view, computer: 'cloud', team: 's:srv_1' });
    expect(computers.map((c) => c.key)).toEqual(['local', 'cloud', 'server:srv_1', 'server:srv_2', 'server:srv_3', 'cloud:team_acme']);
    expect(computers.map((c) => c.current)).toEqual([false, false, true, false, false, false]);
    expect(computers.slice(2, 5).map((c) => [c.kind, c.team, c.name, c.server, c.warn, c.pending])).toEqual([
      ['cloud', 's:srv_1', 'Hetzner box', 'online', false, false],
      ['cloud', 's:srv_2', 'Home server', 'paused', true, false],
      ['cloud', 's:srv_3', 'Attic', 'offline', false, false],
    ]);
    pickComputer(computers[3]!);
    expect(switchComputer.mock.calls).toEqual([['cloud', 's:srv_2']]);
  });

  it('offers Add a computer to a person with a plan of their own while servers are offered, even with no cloud computer to add', async () => {
    const on = await withServers('running', []);
    expect(computerList({ ...base, view: { ...on, computers: undefined, servers: { slots: 1, used: 0 } }, computer: 'cloud' }).canAddMore).toBe(true);
    expect(computerList({ ...base, view: { ...on, computers: undefined, servers: undefined }, computer: 'cloud' }).canAddMore).toBe(false);
  });

  it('gives each server its dot (online, slow, offline; none while paused) and, off screen, how many of its chats are unread', async () => {
    const view = await withServers('running', [{ name: 'A' }, { name: 'B', late: true }, { name: 'C', state: 'offline' }, { name: 'D', state: 'paused' }]);
    const servers = (o: Partial<Parameters<typeof computerList>[0]> = {}) => computerList({ ...base, view, computer: 'local', ...o }).computers.filter((c) => c.server);
    expect(servers().map((c) => c.signal)).toEqual(['online', 'slow', 'offline', null]);
    // the app's own check counts over the read: a slow round trip, an answer from one the read called offline, no answer
    const now = Date.now();
    const checks = { srv_1: { at: now, ok: true, ms: 2400 }, srv_3: { at: now, ok: true, ms: 120 }, srv_4: { at: now, ok: false } };
    expect(servers({ checks, now }).map((c) => c.signal)).toEqual(['slow', 'slow', 'online', null]);
    const unread = { 'server:srv_1': 3, 'server:srv_2': 0, 'server:srv_4': 12 };
    expect(servers({ unread }).map((c) => c.unread)).toEqual([3, undefined, undefined, 12]);
    // the one on screen shows none
    expect(servers({ unread, computer: 'cloud', team: 's:srv_1' }).map((c) => c.unread)).toEqual([undefined, undefined, undefined, 12]);
  });

  it('is the rail as on main while the account offers none: a listed server is left out', async () => {
    const off = await withServers('personal-team', [{ name: 'Hetzner box' }], { off: true });
    const none = { ...off, computers: off.computers?.filter((c) => c.kind !== 'server') };
    // what the app knows of servers (a check, unread chats) changes nothing either
    const list = (v: CloudAccountView) => computerList({ ...base, view: v, computer: 'cloud', checks: { srv_1: { at: Date.now(), ok: false } }, unread: { 'server:srv_1': 4 } });
    expect(list(off)).toEqual(list(none));
    expect(list(off).computers.map((c) => c.key)).toEqual(['local', 'cloud', 'cloud:team_acme']);
  });
});

describe('keys', async () => {
  const { placeKey } = await import('./cloudClient');
  const { savedCloudComputer } = await import('@appubot/chat-core');
  it('gives a server the key server:<id> and reads it back to its slot; the others keep theirs', () => {
    expect(placeKey('cloud', 's:srv_1')).toBe('server:srv_1');
    expect(savedCloudComputer('server:srv_1')).toEqual({ team: 's:srv_1' });
    expect([placeKey('cloud'), placeKey('cloud', 'c:ws_1'), placeKey('cloud', 'team_acme'), placeKey('local')]).toEqual(['cloud', 'cloud:c:ws_1', 'cloud:team_acme', 'local']);
    expect(savedCloudComputer('server:')).toBeNull();
  });
});

describe('setting one up', async () => {
  const { nextServerStep, CLAIM_POLL_MS } = await import('./AddServer');
  const claim: CloudServerClaim = { id: 'clm_1', code: 'K7QM-9TDW-X2PH', expiresAt: 10_000, command: 'curl -fsSL https://account.appubot.com/server | sh -s -- K7QM-9TDW-X2PH' };
  const server = { id: 'srv_9', hostName: 'hetzner-cx32', specs: SPECS, check: '4821' };

  it('waits, then shows the server found, the code run out, or ends once the claim is done', () => {
    expect(CLAIM_POLL_MS).toBe(2000);
    expect(nextServerStep(claim, { state: 'waiting' }, 5_000)).toBeNull();
    expect(nextServerStep(claim, null, 5_000)).toBeNull();
    expect(nextServerStep(claim, { state: 'found', server }, 5_000)).toEqual({ kind: 'found', claim, server });
    expect(nextServerStep(claim, { state: 'expired' }, 5_000)).toEqual({ kind: 'expired' });
    expect(nextServerStep(claim, { state: 'done', server }, 5_000)).toBe('done');
    // the server is downloading: the code lasts longer, and the dialog with it
    expect(nextServerStep(claim, { state: 'waiting', expiresAt: 60_000 }, 11_000)).toEqual({ kind: 'waiting', claim: { ...claim, expiresAt: 60_000 } });
    // past its time with no answer: expired here too
    expect(nextServerStep(claim, null, 10_001)).toEqual({ kind: 'expired' });
  });

  it('draws the line to run, unbroken but at its spaces, with the wait and Copy under it, then the server: host name, machine, check number and its Name', async () => {
    const { ServerSetupBody, ServerSetupFooter } = await import('./AddServer');
    const copying = { copied: false, copy: () => {} };
    type Step = Parameters<typeof ServerSetupBody>[0]['step'];
    const body = (step: Step) => renderToStaticMarkup(createElement(ServerSetupBody, { step, command: claim.command, copying, name: 'hetzner-cx32', setName: () => {}, onSubmit: () => {} }));
    const footer = (step: Step) => renderToStaticMarkup(createElement(ServerSetupFooter, { step, copying, onOpen: () => {}, onNotMine: () => {}, onNewCode: () => {} }));
    const waiting = body({ kind: 'waiting', claim });
    expect(waiting.replace(/<[^>]+>/g, '')).toBe(claim.command);
    expect([...waiting.matchAll(/<span class="whitespace-nowrap">([^<]*)<\/span>/g)].map((m) => m[1])).toEqual(['curl -fsSL', 'https://account.appubot.com/server', '| sh -s -- K7QM-9TDW-X2PH']);
    const wait = footer({ kind: 'waiting', claim });
    expect(wait).toContain('Copy command');
    expect(wait).toContain('Waiting for your server');
    expect(wait).toMatch(/<p aria-hidden="false"[^>]*>The code works until/);
    // it keeps its room from the start, and isn't said yet
    expect(wait).toMatch(/<p role="status" aria-hidden="true"[^>]*>Nothing yet\?/);
    const found = body({ kind: 'found', claim, server });
    for (const w of ['hetzner-cx32', '8 GB RAM · 4 vCPU · 80 GB disk', '4821', 'Name']) expect(found).toContain(w);
    expect(footer({ kind: 'found', claim, server }).replace(/<[^>]+>/g, ' ')).toMatch(/Not mine\s+Open/);
  });
});

describe('screens', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } }; });
  const draw = (view: CloudAccountView, page: () => unknown): string => {
    Object.assign(cloudState, { view, supported: true, busy: {} });
    return renderToStaticMarkup(createElement(page as never));
  };
  const words = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  it('Add a computer ends with Your own server, Included: Set up with a place left, Upgrade without', async () => {
    const { AddComputerCards } = await import('../billing/AddComputer');
    const cards = () => createElement(AddComputerCards, { onClose: () => {}, onServer: () => {} });
    const free = words(draw(await withServers('running', [{}], { slots: 2 }), cards));
    expect(free).toMatch(/Your own server Included Set up/);
    expect(free).toContain('Add Pro');
    const full = words(draw(await withServers('running', [{}, {}], { slots: 2 }), cards));
    expect(full).toMatch(/Your own server Included Upgrade/);
  });

  it('Billing has a Servers section with each server, Included, Remove behind its ⋯, and no count', async () => {
    const { BillingView } = await import('../billing/Billing');
    const html = words(draw({ ...(await withServers('running', [{ name: 'Hetzner box' }], { slots: 2 })), teams: [] }, BillingView));
    expect(html).toMatch(/Servers Hetzner box Included/);
    expect(html).not.toContain('1 of 2');
  });

  it('Billing has no Servers section without a server, places for one or not', async () => {
    const { BillingView } = await import('../billing/Billing');
    expect(words(draw({ ...(await withServers('running', [], { slots: 2 })), teams: [] }, BillingView))).not.toContain('Servers');
    expect(words(draw({ ...(await withServers('no-plan', [], { slots: 0 })), teams: [] }, BillingView))).not.toContain('Servers');
  });

  it('Settings › Account lists each server with Online, Offline or Paused and its machine', async () => {
    const { AccountSection } = await import('../settings/sections/Account');
    const html = words(draw(await withServers('running', [{ name: 'Hetzner box' }, { name: 'Home server', state: 'paused' }, { name: 'Attic', state: 'offline' }]), AccountSection));
    expect(html).toMatch(/Hetzner box Online 8 GB RAM · 4 vCPU · 80 GB disk Manage/);
    expect(html).toMatch(/Home server Paused/);
    expect(html).toMatch(/Attic Offline/);
  });

  it('every screen is as on main while the account offers none, a server in the read or not, and nothing about servers is asked', async () => {
    const { AddComputerCards } = await import('../billing/AddComputer');
    const { BillingView } = await import('../billing/Billing');
    const { AccountSection } = await import('../settings/sections/Account');
    const cards = () => createElement(AddComputerCards, { onClose: () => {}, onServer: () => {} });
    for (const state of ['running', 'personal-team', 'no-plan'] as const) {
      const off = { ...(await withServers(state, [{ name: 'Hetzner box' }], { off: true })) };
      const none = { ...off, computers: off.computers?.filter((c) => c.kind !== 'server') };
      for (const page of [cards, BillingView, AccountSection]) {
        // each drawing names its places afresh (lib/said.ts)
        const drawn = (v: typeof off) => draw(v, page).replace(/ data-said="[^"]*"/g, '');
        const a = drawn(off);
        expect(a, `${state} ${page.name}`).toBe(drawn(none));
        expect(words(a)).not.toMatch(/Hetzner box|Your own server|Servers|Set up/);
      }
    }
    for (const f of Object.values(calls)) expect(f).not.toHaveBeenCalled();
  });
});
