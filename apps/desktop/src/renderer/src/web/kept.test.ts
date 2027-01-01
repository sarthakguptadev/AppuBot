/**
 * What the web app draws from this browser before the backend has said anything (web/kept.ts, web/webCore.ts): the
 * account as it was, for the person the page was answered for and nobody else, gone with the session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const early = vi.hoisted(() => vi.fn(async () => false));
vi.mock('../features/cloud/brainEarly', async (orig) => ({ ...(await orig<object>()), openBrainEarly: early }));
const kv = new Map<string, unknown>();
vi.mock('./webNative', async (orig) => ({
  ...(await orig<typeof import('./webNative')>()),
  kvGet: async (k: string) => structuredClone(kv.get(k)),
  kvSet: async (k: string, v: unknown) => { if (v === undefined) kv.delete(k); else kv.set(k, structuredClone(v)); },
  kvKeys: async () => [...kv.keys()],
  kvChange: async (k: string, edit: (was: unknown) => Record<string, unknown>) => { for (const [key, v] of Object.entries(edit(structuredClone(kv.get(k))))) { if (v === undefined) kv.delete(key); else kv.set(key, structuredClone(v)); } },
}));

const g = globalThis as Record<string, unknown>;
const root = { style: { visibility: '' } };
let person: string | null = null;
const went: string[] = [];
let reloads = 0;
g.location = { search: '', hash: '', pathname: '/', origin: 'https://web.test', assign: (to: string) => { went.push(to); }, reload: () => { reloads++; } };
g.window = { addEventListener() {}, removeEventListener() {}, location: g.location };
g.document = {
  visibilityState: 'visible', documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener() {}, removeEventListener() {},
  querySelector: (q: string) => (q === 'meta[name="appubot-person"]' && person ? { content: person } : null),
  getElementById: (id: string) => (id === 'root' ? root : null),
};
const bag = (): Record<string, unknown> => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };
g.localStorage = bag();
g.sessionStorage = bag();

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

/** the page opened afresh: its modules as a new load has them */
async function open(o: { person: string | null; account: string; overview?: () => Promise<unknown> }) {
  person = o.person;
  vi.resetModules();
  const { createWebCore } = await import('./webCore');
  const core = createWebCore();
  let answer: (v: unknown) => void = () => undefined;
  let refuse: (e: unknown) => void = () => undefined;
  const overview = vi.fn(o.overview ?? (() => new Promise((ok, no) => { answer = ok; refuse = no; })));
  const api = (core as unknown as { api: Record<string, unknown> }).api;
  Object.assign(api, { overview, catalog: async () => ({ plans: [] }) });
  Object.assign(core, { wireFor: async (brain: boolean) => brain || undefined });
  const view = () => (core as unknown as { view: { account?: { id: string }; brainWire?: boolean } }).view;
  core.connect();
  await settle();
  return { core, view, overview, read: async (over: Record<string, unknown> = {}) => { answer({ account: { id: o.account, email: 'x@x.test' }, computer: { state: 'none' }, teams: [], brain: true, ...over }); await settle(); }, refuse: async (e: unknown) => { refuse(e); await settle(); } };
}
/** a visit that read the account and kept a copy of its cloud */
async function visit(who: string, account: string): Promise<void> {
  const o = await open({ person: who, account });
  await o.read();
  await o.core.call('cloudAccount.cacheSet', { data: `bots of ${account}` });
  o.core.close();
}
const copyOf = async (core: { call: (m: 'cloudAccount.cacheGet', p: object) => Promise<{ data: string } | null> }) => (await core.call('cloudAccount.cacheGet', {}))?.data ?? null;

describe('what this browser keeps of a person', () => {
  beforeEach(() => { kv.clear(); went.length = 0; reloads = 0; root.style.visibility = ''; g.localStorage = bag(); g.sessionStorage = bag(); });

  it('is there before the account is read, which goes on behind it', async () => {
    await visit('ada-hash', 'acc_ada');
    const o = await open({ person: 'ada-hash', account: 'acc_ada' });
    expect(o.core.state).toBe('connected');
    expect(o.view()).toMatchObject({ account: { id: 'acc_ada' }, brainWire: true });
    expect(await copyOf(o.core as never)).toBe('bots of acc_ada');
    expect(o.overview).toHaveBeenCalledTimes(1);
    await o.read({ computer: { state: 'running' } });
    expect(o.view()).toMatchObject({ computer: { state: 'running' } });
    o.core.close();
  });

  it('is not drawn for another person, one on the same plan too, nor where the page names nobody', async () => {
    await visit('ada-hash', 'acc_ada');
    for (const who of ['bob-hash', null]) {
      const o = await open({ person: who, account: 'acc_bob' });
      expect(o.core.state).toBe('connecting');
      expect(o.view().account).toBeUndefined();
      expect(await copyOf(o.core as never)).toBeNull();
      await o.read({ teams: [{ team: { id: 'acc_ada', name: 'Ada’s' }, brain: true }] });
      expect(o.core.state).toBe('connected');
      expect(await copyOf(o.core as never)).toBeNull();
      o.core.close();
    }
    // and nothing of the person before is left once somebody else is read here
    expect([...kv.keys()].filter((k) => k.includes('ada'))).toEqual([]);
  });

  it('connects ahead of the account only where the page names its person', async () => {
    early.mockClear();
    (await open({ person: null, account: 'acc_ada' })).core.close();
    expect(early).not.toHaveBeenCalled();
    (await open({ person: 'ada-hash', account: 'acc_ada' })).core.close();
    expect(early).toHaveBeenCalledTimes(1);
  });

  it('is all gone at a sign-out, the screen with it, and nothing puts it back', async () => {
    await visit('ada-hash', 'acc_ada');
    kv.set('chatPicture', 'mine');
    vi.stubGlobal('fetch', async () => new Response(''));
    const o = await open({ person: 'ada-hash', account: 'acc_ada' });
    await o.core.call('cloudAccount.signOut' as never, {} as never);
    await o.read();
    await o.core.call('cloudAccount.cacheSet', { data: 'late' });
    // their own picture behind the chat too
    expect([...kv.keys()]).toEqual([]);
    expect(root.style.visibility).toBe('hidden');
    expect(went).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('goes when the backend says the session is over', async () => {
    await visit('ada-hash', 'acc_ada');
    vi.stubGlobal('fetch', async () => Response.json({ error: { code: 'unauthorized', message: 'Sign in.' } }, { status: 401 }));
    person = 'ada-hash';
    vi.resetModules();
    const { createWebCore } = await import('./webCore');
    const core = createWebCore();
    core.connect();
    await settle();
    expect([...kv.keys()]).toEqual([]);
    expect(root.style.visibility).toBe('hidden');
    expect(went).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it('a page left open for one person starts over, once, when the browser is somebody else’s', async () => {
    await visit('ada-hash', 'acc_ada');
    const sent: (string | null)[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => { sent.push(new Headers(init.headers).get('x-appubot-person')); return Response.json({ error: { code: 'other_person', message: 'Reload.' } }, { status: 409, headers: { 'x-appubot-person': 'other' } }); });
    person = 'ada-hash';
    vi.resetModules();
    const { createWebCore } = await import('./webCore');
    const core = createWebCore();
    core.connect();
    await settle();
    expect(sent.every((s) => s === 'ada-hash')).toBe(true);
    expect(reloads).toBe(1);
    expect(root.style.visibility).toBe('hidden');
    vi.unstubAllGlobals();
  });

  it('of a team’s cloud goes once the account no longer lists the team, its pages and pictures too', async () => {
    const team = (id: string) => ({ team: { id, name: id }, computer: null, brain: true });
    const o = await open({ person: 'ada-hash', account: 'acc_ada' });
    await o.read({ account: { id: 'acc_ada', email: 'x@x.test', teams: [{ id: 't1' }, { id: 't2' }] }, teams: [team('t1'), team('t2')] });
    const { webKeep } = await import('../lib/webKeep');
    for (const [slot, dir] of [[undefined, 'own'], ['t1', 'team-t1'], ['t2', 'team-t2']] as const) {
      await webKeep()!.save(dir, `file_${dir}`, { data: 'p', type: 'text/html', checkedAt: 1 });
      await o.core.call('cloudAccount.cacheSet', { ...(slot ? { team: slot } : {}), data: `"file_${dir}"` });
    }
    o.core.close();
    const next = await open({ person: 'ada-hash', account: 'acc_ada' });
    await next.read({ account: { id: 'acc_ada', email: 'x@x.test', teams: [{ id: 't2' }] }, teams: [team('t2')] });
    expect([...kv.keys()].filter((k) => /^(cache|page):/.test(k)).sort()).toEqual(['cache:acc_ada:', 'cache:acc_ada:t2', 'page:acc_ada', 'page:acc_ada:own:file_own', 'page:acc_ada:team-t2:file_team-t2']);
    next.core.close();
  });
});
