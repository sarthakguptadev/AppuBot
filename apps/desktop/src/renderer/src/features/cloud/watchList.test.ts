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

import { RETRY_MS, WATCH_MAX, WATCHLESS_THROUGH, resetWatches, setWatchDeps, watchAll, watchTargets, watchedKeys } from './watchList';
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

  it('after a drop, only on a newer read; after a failed try, not for a while', () => {
    const memory = { ...none, droppedAt: new Map([['cloud', NOW]]) };
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW), { memory })).toEqual([]);
    expect(targets([cloud('cloud')], account({ state: 'running', version: 31 }, {}, NOW + 1), { memory })).toEqual(['cloud']);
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
let fresh: CloudAccountView | null;
let now = NOW;
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
const bot = (id: string, name = id) => ({ id, name } as Bot);
const thread = (id: string, botId: string, extra: Record<string, unknown> = {}) => ({ id, botId, title: id, status: 'idle', commands: [], updatedAt: 1, ...extra });

beforeEach(() => {
  made = [];
  now = NOW;
  doc.visibilityState = 'visible';
  useRosters.setState({ lists: {} });
  setWatchDeps({
    connection: async (team) => ({ publicUrl: 'https://x.agent37.app', token: 't', key: 'k', deviceId: 'd', hostName: 'Cloud', ...(team ? { team } : {}) } as never),
    client: () => { const c = new FakeComputer(); made.push(c); return c; },
    freshView: async () => { if (fresh) useCloud.setState({ view: fresh }); return fresh; },
    held: () => null,
    now: () => now,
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

    // connected, then it drops (it went to sleep): closed, never reconnected by the client or by the rules
    now += RETRY_MS;
    awake(31, now);
    await flush();
    expect(made).toHaveLength(1);
    const c = made[0]!;
    c.hello([WATCH_FEATURE], {});
    c.set('reconnecting');
    await flush();
    expect(c.closes).toBe(1);
    expect(c.connects).toBe(1);
    now += RETRY_MS * 2;
    // the view as it was (no read since the drop): still nothing
    useCloud.setState({ view: { ...useCloud.getState().view! } });
    await flush();
    expect(made).toHaveLength(1);
    // a newer read saying it is running again
    awake(31, now);
    await flush();
    expect(made).toHaveLength(2);
  });
});
