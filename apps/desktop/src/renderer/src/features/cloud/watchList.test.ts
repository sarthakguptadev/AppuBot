/**
 * Every computer's bots live under All (watchList.ts): which computers get a watch connection (the cap, the image that
 * can't watch, awake only), and the connections themselves: following the list, closing on sleep, hide or a pick, and
 * never waking a computer (no connection on a stale or sleeping read, no reconnect after a drop).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WATCH_FEATURE, type Bot, type CloudAccountView, type EventName, type Snapshot } from '@appubot/protocol';

// the window's visibility (no DOM here; set once the modules are loaded, as they read none at load)
const doc = { visibilityState: 'visible' as 'visible' | 'hidden', hasFocus: () => true, listeners: [] as (() => void)[], addEventListener(_: string, f: () => void) { doc.listeners.push(f); }, removeEventListener() {} };
(globalThis as { document?: unknown }).document = doc;

vi.mock('../../lib/native', () => ({ native: () => ({ version: 'test' }) }));
vi.mock('../../lib/macName', () => ({ macName: () => 'Test Mac' }));

import { REOPEN_MS, RETRY_MS, SETTLE_MS, STEADY_MS, WATCH_MAX, WATCHLESS_THROUGH, reopenAfter, resetWatches, setWatchDeps, watchAll, watchCall, watchTargets, watchedKeys } from './watchList';
import { useCloud } from './cloudAccount';
import { useRosters } from './rosters';
import { getState } from '../../lib/store';
import type { GatewayLike } from '../../lib/gateway';

/* ---------- the account and the computers ---------- */

const NOW = 1_000_000;
const computer = (state: string, version?: number) => ({ state, noticeSeq: 0, computer: { id: 'x', region: 'us', publicUrl: 'https://x.agent37.app', hostName: 'Cloud', recentWakes: [], ...(version !== undefined ? { version } : {}) } });
function account(own: { state: string; version?: number } | null, teams: Record<string, { state: string; version?: number }> = {}, readAt = NOW): CloudAccountView {
  return {
    signedIn: true, readAt,
    ...(own ? { computer: computer(own.state, own.version) } : {}),
    teams: Object.entries(teams).map(([id, c]) => ({ team: { id, name: id }, paired: true, computer: computer(c.state, c.version) })),
  } as unknown as CloudAccountView;
}
const local = { key: 'local', kind: 'local' as const, current: true, pending: false };
const cloud = (key: string, team?: string, extra: Record<string, unknown> = {}) => ({ key, kind: 'cloud' as const, ...(team ? { team } : {}), current: false, pending: false, ...extra });
const none = { lacking: new Map(), droppedAt: new Map(), triedAt: new Map() };
const targets = (computers: Parameters<typeof watchTargets>[0]['computers'], view: CloudAccountView | null, extra: Partial<Parameters<typeof watchTargets>[0]> = {}) =>
  watchTargets({ computers, view, visible: true, held: null, memory: none, now: NOW, ...extra }).map((t) => t.key);

describe('which computers are followed', () => {
  it('an awake cloud computer on an image that can watch, not on screen', () => {
    expect(targets([local, cloud('cloud')], account({ state: 'running', version: WATCHLESS_THROUGH + 1 }))).toEqual(['cloud']);
    // on screen, being set up, or still holding its own connection: not
    expect(targets([cloud('cloud', undefined, { current: true })], account({ state: 'running', version: 31 }))).toEqual([]);
    expect(targets([cloud('cloud', undefined, { pending: true })], account({ state: 'running', version: 31 }))).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }), { held: 'cloud' })).toEqual([]);
  });

  it('never a sleeping, waking or stopped one, nor one the account doesn\'t list', () => {
    for (const state of ['asleep', 'waking', 'stopped', 'on-hold']) expect(targets([cloud('cloud')], account({ state, version: 31 }))).toEqual([]);
    expect(targets([cloud('cloud:team_a', 'team_a')], account({ state: 'running', version: 31 }))).toEqual([]);
    expect(targets([cloud('cloud')], null)).toEqual([]);
  });

  it('never an image from before watch connections (revision 30 and older, or none said): it keeps its saved copy', () => {
    expect(targets([cloud('cloud')], account({ state: 'running', version: 30 }))).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 29 }))).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running' }))).toEqual([]);
    // found unable on its image: left alone until the image changes
    const lacking = new Map([['cloud', 31]]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }), { memory: { ...none, lacking } })).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 32 }), { memory: { ...none, lacking } })).toEqual(['cloud']);
  });

  it('a server while it is online; one found unable stays a copy', () => {
    expect(targets([cloud('server:s1', 's:s1', { server: 'online' }), cloud('server:s2', 's:s2', { server: 'offline' }), cloud('server:s3', 's:s3', { server: 'paused' })], account(null))).toEqual(['server:s1']);
    expect(targets([cloud('server:s1', 's:s1', { server: 'online' })], account(null), { memory: { ...none, lacking: new Map([['server:s1', null]]) } })).toEqual([]);
  });

  it('a cloud whose bots run in the cloud itself, the person\'s own or one shared with them, whatever its computer', () => {
    const view = { ...account(null, { team_a: { state: 'none' } }), brain: true, brainWire: true } as CloudAccountView;
    view.teams![0]!.brain = true;
    expect(targets([cloud('cloud'), cloud('cloud:team_a', 'team_a', { current: true })], view)).toEqual(['cloud']);
    expect(targets([cloud('cloud', undefined, { current: true }), cloud('cloud:team_a', 'team_a')], view)).toEqual(['cloud:team_a']);
    // dropped: again after its wait, with no newer read of the account
    const memory = { ...none, droppedAt: new Map([['cloud', NOW]]) };
    expect(targets([cloud('cloud')], view, { memory, now: NOW + REOPEN_MS[0]! - 1 })).toEqual([]);
    expect(targets([cloud('cloud')], view, { memory, now: NOW + REOPEN_MS[0]! })).toEqual(['cloud']);
  });

  it('at most WATCH_MAX, in the list\'s order', () => {
    const teams = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`t${i}`, { state: 'running', version: 31 }]));
    const list = [local, ...Object.keys(teams).map((id) => cloud(`cloud:${id}`, id))];
    expect(WATCH_MAX).toBe(4);
    expect(targets(list, account(null, teams))).toEqual(['cloud:t0', 'cloud:t1', 'cloud:t2', 'cloud:t3']);
    // one asleep makes room for the next
    expect(targets(list, account(null, { ...teams, t1: { state: 'asleep', version: 31 } }))).toEqual(['cloud:t0', 'cloud:t2', 'cloud:t3', 'cloud:t4']);
  });

  it('nothing while the window is hidden', () => {
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }), { visible: false })).toEqual([]);
  });

  it('after a drop, once its wait is over, never on a read from just after it; after a failed try, not for a while', () => {
    const memory = { ...none, droppedAt: new Map([['cloud', NOW]]) };
    const at = NOW + REOPEN_MS[0]!;
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW), { memory, now: at - 1 })).toEqual([]);
    // a read from before the drop: the try reads afresh (watchList's own fresh read)
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW - 1), { memory, now: at })).toEqual(['cloud']);
    // one taken within SETTLE_MS of the drop may not know it went to sleep
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW + SETTLE_MS - 1), { memory, now: at })).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW + SETTLE_MS), { memory, now: at })).toEqual(['cloud']);
    // drops in a row wait longer each time
    const third = { ...memory, drops: new Map([['cloud', 3]]) };
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW + REOPEN_MS[2]!), { memory: third, now: NOW + REOPEN_MS[2]! - 1 })).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW + REOPEN_MS[2]!), { memory: third, now: NOW + REOPEN_MS[2]! })).toEqual(['cloud']);
    const tried = { ...none, triedAt: new Map([['cloud', NOW]]) };
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }), { memory: tried, now: NOW + RETRY_MS - 1 })).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }), { memory: tried, now: NOW + RETRY_MS })).toEqual(['cloud']);
  });
});

/* ---------- the connections ---------- */

class FakeComputer implements GatewayLike {
  state: GatewayLike['state'] = 'idle';
  snapshot: Snapshot | null = null;
  serverFeatures: readonly string[] = [];
  connects = 0;
  closes = 0;
  private any = new Set<(e: EventName, p: unknown, seq: number) => void>();
  private states = new Set<(s: GatewayLike['state'], err?: string) => void>();
  connect(): void { this.connects += 1; this.set('connecting'); }
  close(): void { this.closes += 1; this.set('closed'); }
  call(): never { throw new Error('a watch asks nothing'); }
  onAny(fn: (e: EventName, p: unknown, seq: number) => void) { this.any.add(fn); return () => { this.any.delete(fn); }; }
  onState(fn: (s: GatewayLike['state'], err?: string) => void) { this.states.add(fn); return () => { this.states.delete(fn); }; }
  fileUrl(): string { return ''; }
  set(s: GatewayLike['state']): void { this.state = s; for (const f of [...this.states]) f(s); }
  hello(features: string[], snap: Partial<Snapshot>): void {
    this.serverFeatures = features;
    this.snapshot = { bots: [], threads: [], groups: [], pendingPermissions: [], ...snap } as Snapshot;
    this.set('connected');
    this.emit('hello' as EventName, this.snapshot);
  }
  emit(e: EventName, p: unknown): void { for (const f of [...this.any]) f(e, p, 1); }
}

let made: FakeComputer[] = [];
let brains: (string | undefined)[] = [];
let fresh: CloudAccountView | null;
let now = NOW;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const bot = (id: string, name = id) => ({ id, name } as Bot);
const thread = (id: string, botId: string, extra: Record<string, unknown> = {}) => ({ id, botId, title: id, status: 'idle', commands: [], updatedAt: 1, ...extra });

beforeEach(() => {
  made = [];
  brains = [];
  now = NOW;
  doc.visibilityState = 'visible';
  useRosters.setState({ lists: {} });
  setWatchDeps({
    connection: async (team) => ({ publicUrl: 'https://x.agent37.app', token: 't', key: 'k', deviceId: 'd', hostName: 'Cloud', ...(team ? { team } : {}) } as never),
    client: () => { const c = new FakeComputer(); made.push(c); return c; },
    brainClient: (team) => { const c = new FakeComputer(); made.push(c); brains.push(team); return c; },
    freshView: async () => { if (fresh) useCloud.setState({ view: fresh }); return fresh; },
    held: () => null,
    now: () => now,
    atMac: async () => true,
  });
});
afterEach(() => { resetWatches(); setWatchDeps(null); useCloud.setState({ view: null }); });

function awake(version = 31, readAt = now): void {
  fresh = account({ state: 'running', version }, {}, readAt);
  useCloud.setState({ view: fresh });
}

describe('a watch connection', () => {
  it('follows an awake computer\'s list: working, the last line, waiting on you and unread', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    await flush();
    expect(made).toHaveLength(1);
    const c = made[0]!;
    expect(c.connects).toBe(1);
    c.hello([WATCH_FEATURE], { bots: [bot('ada')], threads: [thread('t1', 'ada')] as never });
    expect(useRosters.getState().lists.cloud).toMatchObject({ live: true, bots: [{ id: 'ada' }] });
    c.emit('thread.updated', thread('t1', 'ada', { status: 'running', lastMessagePreview: 'Reading the report' }));
    expect(useRosters.getState().lists.cloud!.threads[0]).toMatchObject({ status: 'running', lastMessagePreview: 'Reading the report' });
    c.emit('permission.requested', { id: 'p1', threadId: 't1', botId: 'ada', title: 'Run', kind: 'other', options: [] });
    expect(useRosters.getState().lists.cloud!.asks).toEqual([{ id: 'p1', threadId: 't1' }]);
    c.emit('permission.resolved', { id: 'p1', optionId: 'allow' });
    expect(useRosters.getState().lists.cloud!.asks).toEqual([]);
    c.emit('message.completed', { threadId: 't1', messageId: 'm1', status: 'complete' });
    expect(getState().unread.t1).toBe('m1');
  });

  it('someone on a shared plan keeps the bots of their own cloud listed: it is followed with nothing asked of it', async () => {
    const view = { ...account(null, { team_a: { state: 'none' } }), brain: true, brainWire: true } as CloudAccountView;
    view.teams![0]!.brain = true;
    useCloud.setState({ view });
    watchAll([cloud('cloud'), cloud('cloud:team_a', 'team_a', { current: true })]);
    await flush();
    expect(brains).toEqual([undefined]);
    // (the cloud names no `watch`; saying the person is there would throw here)
    made[0]!.hello(['batch', 'brain'], { bots: [bot('appu', 'AppuBot')], threads: [thread('t1', 'appu')] as never });
    expect(useRosters.getState().lists.cloud).toMatchObject({ live: true, bots: [{ id: 'appu' }] });
    made[0]!.emit('bot.updated', bot('ada'));
    expect(useRosters.getState().lists.cloud!.bots.map((b) => b.id)).toEqual(['appu', 'ada']);
  });

  it('closes when the computer sleeps, and its list stays as it was last', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    await flush();
    made[0]!.hello([WATCH_FEATURE], { bots: [bot('ada')] });
    useCloud.setState({ view: account({ state: 'asleep', version: 31 }, {}, now + 1000) });
    await flush();
    expect(watchedKeys()).toEqual([]);
    expect(made[0]!.closes).toBe(1);
    expect(useRosters.getState().lists.cloud).toMatchObject({ live: false, bots: [{ id: 'ada' }] });
  });

  it('closes when the window hides, and opens again when it shows', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    await flush();
    made[0]!.hello([WATCH_FEATURE], {});
    doc.visibilityState = 'hidden';
    doc.listeners.forEach((f) => f());
    await flush();
    expect(made[0]!.closes).toBe(1);
    expect(watchedKeys()).toEqual([]);
    doc.visibilityState = 'visible';
    awake(31, now);
    doc.listeners.forEach((f) => f());
    await flush();
    expect(made).toHaveLength(2);
  });

  it('a try given up because the computer came on screen meanwhile doesn\'t hold back the next one', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    // it comes on screen while the account is read
    watchAll([{ ...local, current: false }, cloud('cloud', undefined, { current: true })]);
    await flush();
    expect(made).toHaveLength(0);
    // and leaves it again a moment later: followed at once
    watchAll([local, cloud('cloud')]);
    await flush();
    expect(made).toHaveLength(1);
  });

  it('closes when one computer is picked in the filter', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    await flush();
    made[0]!.hello([WATCH_FEATURE], {});
    watchAll([]);
    await flush();
    expect(made[0]!.closes).toBe(1);
    expect(watchedKeys()).toEqual([]);
  });

  it('a computer that doesn\'t name watch in its hello is closed at once, takes nothing, and is left alone', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    await flush();
    made[0]!.hello([], { bots: [bot('ada')] });
    await flush();
    expect(made[0]!.closes).toBe(1);
    expect(useRosters.getState().lists.cloud).toBeUndefined();
    now += RETRY_MS * 10;
    awake(31, now);
    await flush();
    expect(made).toHaveLength(1);
  });

  it('never wakes a computer: no connection on a sleeping or stale read, none again after a drop until a newer read', async () => {
    // the account read last says running, the fresh one says it went to sleep
    useCloud.setState({ view: account({ state: 'running', version: 31 }) });
    fresh = account({ state: 'asleep', version: 31 });
    watchAll([local, cloud('cloud')]);
    await flush();
    expect(made).toHaveLength(0);
    // a read that isn't fresh
    now += RETRY_MS;
    fresh = account({ state: 'running', version: 31 }, {}, now - 60_000);
    useCloud.setState({ view: fresh });
    await flush();
    expect(made).toHaveLength(0);

    // connected, then it drops: closed, never reconnected by the client itself
    now += RETRY_MS;
    awake(31, now);
    await flush();
    expect(made).toHaveLength(1);
    const c = made[0]!;
    c.hello([WATCH_FEATURE], {});
    const droppedAt = now;
    c.set('reconnecting');
    await flush();
    expect(c.closes).toBe(1);
    expect(c.connects).toBe(1);
    // the backend went on saying running a moment longer (the sleep wasn't written yet): nothing within the wait
    now += 1_000;
    useCloud.setState({ view: account({ state: 'running', version: 31 }, {}, now) });
    await flush();
    expect(made).toHaveLength(1);
    // the wait over, a fresh read says it is asleep: nothing, and the drop is forgotten
    now = droppedAt + REOPEN_MS[0]!;
    fresh = account({ state: 'asleep', version: 31 }, {}, now);
    useCloud.setState({ view: fresh });
    await flush();
    expect(made).toHaveLength(1);
    // it wakes (the account's push): followed at once, with no wait left from the drop
    now += 2_000;
    awake(31, now);
    await flush();
    expect(made).toHaveLength(2);
  });

  it('reopens after a drop while the computer stays awake: on a fresh read, REOPEN_MS apart and longer each time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      awake();
      watchAll([local, cloud('cloud')]);
      await vi.advanceTimersByTimeAsync(0);
      made[0]!.hello([WATCH_FEATURE], { bots: [bot('ada')] });
      // the network drops it; the account goes on saying running
      made[0]!.set('reconnecting');
      await vi.advanceTimersByTimeAsync(0);
      expect(watchedKeys()).toEqual([]);
      fresh = null;
      now += REOPEN_MS[0]! - 1;
      await vi.advanceTimersByTimeAsync(REOPEN_MS[0]! - 1);
      expect(made).toHaveLength(1);
      // the wait is over: the rules look again by themselves, read the account afresh, and reopen
      now += 1;
      awake(31, now);
      await vi.advanceTimersByTimeAsync(1);
      expect(made).toHaveLength(2);
      made[1]!.hello([WATCH_FEATURE], { bots: [bot('ada')] });
      expect(useRosters.getState().lists.cloud!.live).toBe(true);
      // dropped again at once: a second drop in a row waits longer
      made[1]!.set('closed');
      await vi.advanceTimersByTimeAsync(0);
      now += REOPEN_MS[0]!;
      awake(31, now);
      await vi.advanceTimersByTimeAsync(REOPEN_MS[0]!);
      expect(made).toHaveLength(2);
      now += REOPEN_MS[1]! - REOPEN_MS[0]!;
      awake(31, now);
      await vi.advanceTimersByTimeAsync(REOPEN_MS[1]! - REOPEN_MS[0]!);
      expect(made).toHaveLength(3);
      // a steady connection's drop counts as a first again
      made[2]!.hello([WATCH_FEATURE], {});
      now += STEADY_MS;
      made[2]!.set('closed');
      await vi.advanceTimersByTimeAsync(0);
      now += reopenAfter(1);
      awake(31, now);
      await vi.advanceTimersByTimeAsync(reopenAfter(1));
      expect(made).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says the person is at this Mac, and takes a bot\'s pin or place, only on a computer that takes calls from a watch', async () => {
    awake();
    watchAll([local, cloud('cloud')]);
    await flush();
    const c = made[0]!;
    const calls: [string, unknown][] = [];
    c.call = ((m: string, p: unknown) => { calls.push([m, p]); return Promise.resolve({}); }) as never;
    // an older computer (watch alone): nothing asked of it, and no call goes
    c.hello([WATCH_FEATURE], {});
    await flush();
    expect(calls).toEqual([]);
    expect(watchCall('cloud', 'bots.update', { id: 'ada', patch: { pinned: true } })).toBeNull();
    resetWatches();
    awake(31, now);
    watchAll([local, cloud('cloud')]);
    await flush();
    const d = made[1]!;
    d.call = ((m: string, p: unknown) => { calls.push([m, p]); return Promise.resolve({}); }) as never;
    d.hello([WATCH_FEATURE, 'watch-calls'], {});
    await flush();
    expect(calls).toEqual([['devices.presence', { foreground: true, desk: true }]]);
    expect(watchCall('cloud', 'bots.update', { id: 'ada', patch: { order: 3 } })).not.toBeNull();
    expect(calls[1]).toEqual(['bots.update', { id: 'ada', patch: { order: 3 } }]);
    expect(watchCall('cloud:team_x', 'bots.update', { id: 'ada', patch: { order: 3 } })).toBeNull();
  });
});
