/**
 * On a plan the bots of this computer go to the account by themselves (renderer `bring/auto.ts`), between two real
 * cores as in `botAway.bring.test.ts`. The account's shape is the one it was written for too: a plan, the new cloud,
 * and one of today's computers still there.
 */
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MethodName } from '@appubot/protocol';

const kept = vi.hoisted(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } };
  return m;
});
const sides = vi.hoisted(() => ({ here: null as never, cloud: null as never, carry: null as never, screen: 'local', opened: [] as string[], calls: [] as string[] }));
vi.mock('../../../renderer/src/lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: false }));
vi.mock('../../../renderer/src/lib/gateway', async (real) => ({ ...(await real<object>()), localGateway: () => sides.here, activeComputer: () => sides.screen }));
vi.mock('../../../renderer/src/features/cloud/cloudClient', async (real) => ({ ...(await real<object>()), cloudClientReady: async () => sides.cloud, whileCarrying: (run: () => Promise<unknown>) => run(), switchComputer: async (to: string) => { sides.screen = to; } }));
vi.mock('../../../renderer/src/features/bring/openCame', () => ({ openCame: async (id: string) => { sides.opened.push(id); } }));
vi.mock('../../../renderer/src/features/bring/back', async (real) => ({ ...(await real<object>()), cloudNow: async () => sides.cloud }));
vi.mock('../../../renderer/src/features/transfer/transferIo', () => ({
  transferIo: async () => {
    const cloud = sides.cloud as { call: (m: string, p: unknown) => Promise<never> };
    return {
      carry: sides.carry,
      cloudBots: async () => ((await cloud.call('bots.list', {})) as { id: string; name: string }[]),
      cloudGroups: async () => ((await cloud.call('groups.list', {})) as { id: string; name: string }[]),
      createGroup: async (p: unknown) => cloud.call('groups.create', p),
      setGroupModel: async () => undefined, macRoom: async () => [], restoreRoom: async () => undefined,
    };
  },
}));

import type { Side } from '../../../renderer/src/features/bring/bringRun';
import { carryFile, closeAll, onHere, onThere, reopen, side, world, type World } from '../testing/twoCores';

/** a file of the window's, loaded as it starts: this project's types don't cover the window */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const load = (file: string): Promise<any> => import(/* @vite-ignore */ fileURLToPath(new URL(`../../../renderer/src/${file}.ts`, import.meta.url)));
interface Item { key: string; name: string; status: string; later?: boolean; why?: string; quiet: { state: string }[] }

const DAY = 86_400_000;
const plan = { status: 'active', plan: 'pro', interval: 'monthly', periodStart: Date.now() - DAY, periodEnd: Date.now() + 29 * DAY, cancelAtPeriodEnd: false };
const view = (o: object = {}, sub: object | null = plan) => ({ signedIn: true, paired: true, brain: true, brainWire: true, account: { id: 'acc', email: 'a@b.co', createdAt: 0, signupsOpen: true, status: 'active', ...(sub ? { subscription: sub } : {}) }, ...o });
const OLD = { computer: { state: 'running', noticeSeq: 0, computer: { id: 'i1', region: 'us', publicUrl: 'https://x.agent37.app', hostName: 'Old', recentWakes: [] } } };

/** the cloud says what it can connect; `cut`: the app closes at this call, or the network goes */
let messengers: string[] = [];
let cut: ((m: string) => 'close' | 'gone' | undefined) | null = null;
function wire(w: World): void {
  const over = (s: Side, name: string) => ({ state: 'connected', call: async (m: MethodName, p: never) => {
    sides.calls.push(`${name} ${m}`);
    const how = name === 'cloud' ? cut?.(m) : undefined;
    if (how === 'close') return new Promise(() => undefined);
    if (how === 'gone') throw Object.assign(new Error('gone'), { code: 'not_connected' });
    const r = await s.call(m, p);
    return m === 'system.info' && name === 'cloud' ? { ...(r as object), transfer: { groupRooms: true, messengers } } : r;
  } });
  Object.assign(sides, { here: over(side(w.mac), 'here'), cloud: over(side(w.cloud), 'cloud'), carry: async (f: { id: string }) => ({ id: carryFile(w.mac, w.cloud, f.id) }) });
}
/** the window as it starts: nothing it knew but what is kept. `page`: whether the window is the one in front: the modules load as they do with no page */
const page = (front: boolean | null): void => { (globalThis as { document?: unknown }).document = front === null ? undefined : { visibilityState: 'visible', hasFocus: () => front, addEventListener() {}, removeEventListener() {} }; };
async function app(v: object = view()) {
  page(null);
  vi.resetModules();
  const auto = await load('features/bring/auto');
  const cloud = await load('features/cloud/cloudAccount');
  const store = await load('lib/store');
  const bring = await load('features/bring/bring');
  cloud.useCloud.setState({ view: v as never, supported: true });
  store.setState({ hydrated: true, modal: null, settingsSection: null, bots: [], groups: [], selectedBotId: null, selectedGroupId: null });
  await load('features/chat/drafts');
  page(true);
  const offs: (() => void)[] = [bring.watchBring(), auto.watchAuto()];
  const off = (): void => { for (const f of offs) f(); };
  const result = (): { items: Item[] } | null => auto.useBringResult.getState().result;
  return { look: auto.look as () => Promise<void>, putAway: auto.putAwayResult as () => void, result, off, setState: store.setState, setView: (x: object): void => cloud.useCloud.setState({ view: x as never }) };
}
const there = (w: World): string[] => w.cloud.services.bots.list().map((b) => b.name).filter((n) => n === 'Ada' || n.startsWith('Ada') || n === 'Bo');
const names = (items: readonly { name: string; status: string; later?: boolean }[]) => Object.fromEntries(items.map((i) => [i.name, i.later ? 'later' : i.status]));

beforeEach(() => { kept.clear(); messengers = []; cut = null; Object.assign(sides, { screen: 'local', opened: [], calls: [] }); });
afterEach(async () => { page(null); await closeAll(); });

describe('on a plan, without being asked', () => {
  for (const [shape, extra] of [['with an old computer', OLD], ['without one', {}]] as const) {
    it(`goes once, whole, its routine in one place: an account ${shape}`, async () => {
      const w = await world();
      wire(w);
      kept.set('appubot.cloudWelcomed', JSON.stringify(['bring'])); // "Not now" was pressed
      const a = await app(view(extra));
      await a.look();
      expect(there(w)).toEqual(['Ada']);
      expect([onHere(w.mac, w.bot.id, 'Morning'), onThere(w.cloud, 'Morning')]).toEqual([false, 1]);
      expect(names(a.result()!.items)).toEqual({ Ada: 'done' });
      // looked at again, and after a restart: nothing more goes, and what came is still told until it is put away
      await a.look();
      a.off();
      const b = await app(view(extra));
      await b.look();
      expect(there(w)).toEqual(['Ada']);
      expect(names(b.result()!.items)).toEqual({ Ada: 'done' });
      b.putAway();
      b.off();
      const c = await app(view(extra));
      await c.look();
      expect(c.result()).toBeNull();
      c.off();
    });
  }

  it('asks nothing of anyone else: the free week, a plan running out, no new cloud', async () => {
    const w = await world();
    wire(w);
    for (const v of [view({}, null), view({}, { ...plan, cancelAtPeriodEnd: true }), view({}, { ...plan, status: 'on_hold' }), view({ brain: undefined, brainWire: undefined, ...OLD })]) {
      const a = await app(v);
      await a.look();
      a.off();
    }
    expect(there(w)).toEqual([]);
    expect(sides.calls.filter((c) => c !== 'here bots.away.list')).toEqual([]);
  });

  it('closed half way, it is finished at the next start, and never twice', async () => {
    for (const at of ['bots.import', 'routines.list', 'routines.update']) {
      let w = await world();
      wire(w);
      kept.clear();
      let hit!: () => void;
      const stopped = new Promise<void>((r) => { hit = r; });
      cut = (m) => { if (m !== at) return undefined; hit(); return 'close'; };
      const a = await app();
      void a.look();
      await stopped;
      a.off();
      w = await reopen(w);
      cut = null;
      wire(w);
      const b = await app();
      await b.look();
      await vi.waitFor(() => expect([there(w), onHere(w.mac, w.bot.id, 'Morning'), onThere(w.cloud, 'Morning')], at).toEqual([['Ada'], false, 1]));
      expect(names(b.result()!.items), at).toEqual({ Ada: 'done' });
      b.off();
      await closeAll();
    }
  });

  it('the cloud out of reach: it stays here, working, with nothing said, and goes later', async () => {
    const w = await world();
    wire(w);
    cut = () => 'gone';
    const a = await app();
    await a.look();
    expect([there(w), onHere(w.mac, w.bot.id, 'Morning'), a.result()]).toEqual([[], true, null]);
    cut = null;
    await a.look();
    expect(there(w)).toEqual(['Ada']);
    a.off();
  });

  it('waits for a bot at work', async () => {
    const w = await world();
    wire(w);
    const th = w.mac.services.threads.list({ botId: w.bot.id })[0]!;
    w.mac.services.threads.update(th.id, { status: 'waiting' } as never);
    const a = await app();
    await a.look();
    expect([there(w), a.result()]).toEqual([[], null]);
    w.mac.services.threads.update(th.id, { status: 'idle' } as never);
    await a.look();
    expect(there(w)).toEqual(['Ada']);
    a.off();
  });

  it('after a restart with one still at work, it doesn’t say they are all in', async () => {
    const w = await world();
    const bo = w.mac.services.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    const th = w.mac.services.threads.create({ botId: bo.id });
    w.mac.services.threads.update(th.id, { status: 'waiting' } as never);
    wire(w);
    const a = await app();
    await a.look();
    expect(names(a.result()!.items)).toEqual({ Ada: 'done', Bo: 'later' });
    a.off();
    const b = await app();
    await b.look();
    expect(names(b.result()!.items)).toEqual({ Ada: 'done', Bo: 'later' });
    w.mac.services.threads.update(th.id, { status: 'idle' } as never);
    await b.look();
    expect(names(b.result()!.items)).toEqual({ Ada: 'done', Bo: 'done' });
    b.off();
  });

  it('a bot on Telegram goes on answering from here while the cloud can’t connect it, and says so once', async () => {
    const w = await world();
    const bo = w.mac.services.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    const c = w.mac.services.channels.add({ botId: w.bot.id });
    w.mac.services.channels.save(c.id, { token: '123456:abcdefghijklmnopqrstuvwxyz0123456', enabled: true, allowedUsers: ['7'] });
    wire(w);
    const a = await app();
    await a.look();
    expect(there(w)).toEqual(['Bo']);
    expect(w.mac.services.away.silent(w.bot.id)).toBe(false);
    expect(w.mac.services.away.silent(bo.id)).toBe(true);
    const items = a.result()!.items;
    expect(names(items)).toEqual({ Ada: 'stays', Bo: 'done' });
    expect(items.find((i) => i.name === 'Ada')!.why).toBe('Telegram can’t be connected in the cloud yet');
    a.putAway();
    a.off();
    const b = await app();
    await b.look();
    expect(b.result()).toBeNull();
    b.off();
    // the cloud can now: it goes, and answers there with what was saved here
    messengers = ['telegram'];
    const d = await app();
    await d.look();
    expect(there(w).sort()).toEqual(['Ada', 'Bo']);
    expect(sides.calls).toContain('here bots.away.signIn');
    expect(sides.calls).toContain('cloud channels.configure');
    expect(w.cloud.services.channels.list().some((x) => x.botId === w.cloud.services.bots.list().find((y) => y.name === 'Ada')!.id)).toBe(true);
    d.off();
  });

  it('a messenger that couldn’t be connected there is tried again, and said until it answers', async () => {
    const w = await world();
    const c = w.mac.services.channels.add({ botId: w.bot.id });
    w.mac.services.channels.save(c.id, { token: '123456:abcdefghijklmnopqrstuvwxyz0123456', enabled: true, allowedUsers: ['7'] });
    wire(w);
    messengers = ['telegram'];
    cut = (m) => (m === 'channels.configure' ? 'gone' : undefined);
    const a = await app();
    await a.look();
    expect(there(w)).toEqual(['Ada']);
    const state = (x: typeof a) => x.result()!.items[0]!.quiet[0]!.state;
    expect(state(a)).toBe('offer');
    a.off();
    const answer = sides.cloud as unknown as { call: (m: string, p: unknown) => Promise<unknown> };
    const call = answer.call;
    answer.call = async (m, p) => (m === 'channels.configure' ? { status: 'running' } : call(m, p));
    cut = null;
    const b = await app();
    await b.look();
    expect(state(b)).toBe('on');
    expect(there(w)).toEqual(['Ada']);
    b.off();
  });

  it('the bots of a running workflow stay with the one that can’t go', async () => {
    const w = await world();
    const s = w.mac.services;
    const bo = s.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    const c = s.channels.add({ botId: w.bot.id });
    s.channels.save(c.id, { token: '123456:abcdefghijklmnopqrstuvwxyz0123456', enabled: true, allowedUsers: ['7'] });
    vi.resetModules();
    page(null);
    const { sortOut } = await load('features/bring/auto');
    const bot = (id: string, name: string, quiet: unknown[] = []) => ({ key: `bot:${id}`, kind: 'bot', id, name, status: 'waiting', part: 0, quiet }) as never;
    const flow = (enabled: boolean) => [{ id: 'w', name: 'Daily', enabled, nodes: [{ botId: w.bot.id }, { botId: bo.id }] }] as never;
    const items = [bot(bo.id, 'Bo'), bot(w.bot.id, 'Ada', [{ id: c.id, kind: 'telegram', state: 'offer' }])];
    const none = { kept: new Set<string>(), used: new Set<string>(), there: new Set<string>() };
    expect(names(sortOut(items, { ...none, workflows: flow(true) }))).toEqual({ Ada: 'stays', Bo: 'stays' });
    expect(names(sortOut(items, { ...none, workflows: flow(false) }))).toEqual({ Ada: 'stays', Bo: 'waiting' });
    expect(names(sortOut([bot(bo.id, 'Bo'), bot(w.bot.id, 'Ada')], { ...none, used: new Set([bo.id]), workflows: flow(true) }))).toEqual({ Ada: 'later', Bo: 'later' });
  });

  it('leaves the bots brought back while on this plan, and takes the ones made since', async () => {
    const w = await world();
    wire(w);
    w.mac.services.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    kept.set('appubot.botsKept', JSON.stringify({ account: 'acc', ids: [w.bot.id] }));
    const a = await app();
    await a.look();
    expect(there(w)).toEqual(['Bo']);
    a.off();
  });

  it('a plan that starts after they were brought back takes them too', async () => {
    const w = await world();
    wire(w);
    // the free week ended and they came back; then the person paid
    kept.set('appubot.botsHere', 'acc');
    const a = await app(view({}, null));
    await a.look();
    expect([there(w), kept.get('appubot.botsHere')]).toEqual([[], 'acc']);
    a.setView(view());
    await a.look();
    expect([there(w), kept.has('appubot.botsHere')]).toEqual([['Ada'], false]);
    a.off();
  });

  it('brought back while a plan was on hold: they stay once it is paid, and go with a plan that starts after that one is over', async () => {
    const w = await world();
    wire(w);
    kept.set('appubot.botsHere', 'acc');
    kept.set('appubot.botsKept', JSON.stringify({ account: 'acc', ids: [w.bot.id] }));
    const a = await app(view({}, { ...plan, status: 'on_hold' }));
    a.setView(view());
    await a.look();
    expect(there(w)).toEqual([]);
    a.setView(view({}, null));
    a.setView(view());
    await a.look();
    expect(there(w)).toEqual(['Ada']);
    a.off();
  });

  it('the cloud lost at the start of a later run: what came is told, and the next one waits, without an error', async () => {
    const w = await world();
    wire(w);
    const a = await app();
    await a.look();
    w.mac.services.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    // it answers what it takes (asked twice), and is gone as the run starts
    let asked = 0;
    cut = () => (asked++ < 2 ? undefined : 'gone');
    await a.look();
    expect(names(a.result()!.items)).toEqual({ Ada: 'done', Bo: 'later' });
    expect(a.result()!.items.find((i) => i.name === 'Bo')!.why).toBeUndefined();
    cut = null;
    await a.look();
    expect(names(a.result()!.items)).toEqual({ Ada: 'done', Bo: 'done' });
    a.off();
  });

  it('the chat in front waits while it is in hand, then opens there with what was typed', async () => {
    const w = await world();
    wire(w);
    const a = await app();
    const th = w.mac.services.threads.list({ botId: w.bot.id })[0]!;
    const { drafts } = await load('features/chat/drafts');
    const bots = [{ ...w.mac.services.bots.get(w.bot.id)!, createdAt: 1 }];
    a.setState({ bots, selectedBotId: w.bot.id, selectedThreadId: th.id });
    drafts.set(`thread:${th.id}`, 'half a');
    await a.look();
    expect(there(w)).toEqual([]);
    // the window is behind others now
    page(false);
    await a.look();
    const ada = w.cloud.services.bots.list().find((b) => b.name === 'Ada')!;
    expect([sides.screen, sides.opened[0]]).toEqual(['cloud', ada.id]);
    expect(w.cloud.services.threads.list({ botId: ada.id }).map((x): string => drafts.get(`thread:${x.id}`))).toContain('half a');
    a.off();
  });

  it('what came is no longer told once the bots are back here', async () => {
    const w = await world();
    wire(w);
    const a = await app();
    await a.look();
    expect(names(a.result()!.items)).toEqual({ Ada: 'done' });
    const { useBack } = await load('features/bring/back');
    useBack.setState({ phase: 'running' });
    expect(a.result()).not.toBeNull();
    useBack.setState({ phase: 'finished' });
    expect([a.result(), kept.has('appubot.bringResult')]).toEqual([null, false]);
    a.off();
  });

  for (const first of ['Ada', 'Bo']) it(`a group whose ${first} could go first has both there, whichever way they went`, async () => {
    const w = await world();
    wire(w);
    const s = w.mac.services;
    const bo = s.bots.create({ name: 'Bo', providerId: 'claude-code', instructions: 'x' });
    s.groups.create({ name: 'Crew', botIds: [w.bot.id, bo.id] });
    // the other one's messenger can't be connected there yet, so it stays and the group goes without it
    const c = s.channels.add({ botId: first === 'Ada' ? bo.id : w.bot.id });
    s.channels.save(c.id, { token: '123456:abcdefghijklmnopqrstuvwxyz0123456', enabled: true, allowedUsers: ['7'] });
    const crew = () => w.cloud.services.groups.list().map((g) => g.botIds.map((id) => w.cloud.services.bots.require(id).name).sort());
    const a = await app();
    await a.look();
    expect([there(w), crew()]).toEqual([[first], [[first]]]);
    a.off();
    messengers = ['telegram'];
    const b = await app();
    await b.look();
    expect([there(w).sort(), crew()]).toEqual([['Ada', 'Bo'], [['Ada', 'Bo']]]);
    // one the person takes out there isn't put back
    const g = w.cloud.services.groups.list()[0]!;
    w.cloud.services.groups.update(g.id, { botIds: [g.botIds[0]!] });
    b.off();
    const d = await app();
    await d.look();
    expect(crew()[0]).toHaveLength(1);
    d.off();
  });
});
