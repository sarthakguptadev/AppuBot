import { describe, expect, it } from 'vitest';
import type { Bot, Group, Thread } from '@appubot/protocol';
import { allBots, type ComputerLists } from './allBots';

const bot = (id: string, createdAt: number, extra: Partial<Bot> = {}): Bot => ({ id, name: id, job: '', createdAt, updatedAt: createdAt, pinned: false, ...extra } as Bot);
const thread = (id: string, botId: string, extra: Partial<Thread> = {}): Thread => ({ id, botId, title: id, status: 'idle', updatedAt: 1, lastMessagePreview: `hi from ${id}`, ...extra } as Thread);
const group = (id: string, botIds: string[], lastActiveAt: number, extra: Partial<Group> = {}): Group => ({ id, name: id, botIds, working: [], createdAt: 0, lastActiveAt, pinned: false, ...extra } as Group);
const part = (key: string, bots: Bot[], extra: Partial<ComputerLists> = {}): ComputerLists => ({ key, bots, threads: [], groups: [], here: false, live: false, ...extra });
const opts = { unread: {}, waiting: new Set<string>() };

describe('every computer\'s bots in one list', () => {
  it('lists one computer\'s bots by their places: where they were dragged, else when they were made', () => {
    const out = allBots([part('local', [bot('b', 2), bot('a', 1), bot('c', 3, { order: 0 })], { here: true, live: true })], opts);
    expect(out.listed.map((r) => r.bot.id)).toEqual(['c', 'a', 'b']);
    expect(out.count).toBe(3);
  });

  it('lists every computer\'s bots by their places, a moved one among the others\', pinned tiles too', () => {
    const out = allBots([
      part('local', [bot('mac1', 10), bot('mac2', 30, { order: 15 }), bot('pin1', 1, { pinned: true }), bot('pin2', 2, { pinned: true, order: 0 })], { here: true, live: true }),
      part('cloud', [bot('cloud1', 20), bot('cloud2', 5, { order: 40 })]),
    ], opts);
    expect(out.pinned.map((r) => r.bot.id)).toEqual(['pin2', 'pin1']);
    expect(out.listed.map((r) => `${r.key}/${r.bot.id}`)).toEqual(['local/mac1', 'local/mac2', 'cloud/cloud1', 'cloud/cloud2']);
  });

  it('puts several computers\' bots in the order they were made, pinned ones first, each with its computer', () => {
    const out = allBots([
      part('local', [bot('mac1', 10), bot('mac2', 30, { pinned: true })], { here: true, live: true }),
      part('cloud', [bot('cloud1', 20), bot('cloud2', 5, { pinned: true })]),
    ], opts);
    expect(out.pinned.map((r) => [r.key, r.bot.id])).toEqual([['cloud', 'cloud2'], ['local', 'mac2']]);
    expect(out.listed.map((r) => [r.key, r.bot.id, r.here])).toEqual([['local', 'mac1', true], ['cloud', 'cloud1', false]]);
  });

  it('keeps a bot by the same id on two computers apart', () => {
    const out = allBots([part('cloud', [bot('x', 1)], { here: true, live: true }), part('cloud:team_acme', [bot('x', 2)])], opts);
    expect(out.listed.map((r) => `${r.key}/${r.bot.id}`)).toEqual(['cloud/x', 'cloud:team_acme/x']);
  });

  it('shows no one working or waiting from a saved copy, and unread marks from any computer', () => {
    const threads = [thread('t1', 'a', { status: 'running' }), thread('t2', 'b', { status: 'waiting' })];
    const out = allBots([
      part('local', [bot('a', 1)], { threads: [threads[0]!], here: true, live: true }),
      part('cloud', [bot('b', 2)], { threads: [threads[1]!] }),
    ], { unread: { t2: true }, waiting: new Set() });
    expect(out.listed.map((r) => [r.bot.id, r.presence, r.unread])).toEqual([['a', 'working', false], ['b', null, true]]);
  });

  it('counts approvals asked only on the computer on screen', () => {
    const out = allBots([
      part('local', [bot('a', 1)], { threads: [thread('t1', 'a')], here: true, live: true }),
      part('local2', [bot('b', 2)], { threads: [thread('t9', 'b')], live: true }),
    ], { unread: {}, waiting: new Set(['t1', 't9']) });
    expect(out.listed.map((r) => r.presence)).toEqual(['needs-you', null]);
  });

  it('takes the approvals a list following another computer knows of, never a saved copy\'s', () => {
    const out = allBots([
      part('local', [bot('a', 1)], { threads: [thread('t1', 'a')], here: true, live: true }),
      part('cloud', [bot('b', 2)], { threads: [thread('t9', 'b')], live: true, asks: [{ threadId: 't9' }] }),
      part('cloud:c:x', [bot('c', 3)], { threads: [thread('t5', 'c')], asks: [{ threadId: 't5' }] }),
    ], opts);
    expect(out.listed.map((r) => r.presence)).toEqual([null, 'needs-you', null]);
  });

  it('shows a saved copy\'s last state with `lastState`, as its own computer\'s view shows that copy', () => {
    const out = allBots([
      part('local', [bot('a', 1)], { threads: [thread('t1', 'a')], here: true, live: true }),
      part('cloud', [bot('b', 2)], { threads: [thread('t2', 'b', { status: 'running' })] }),
      part('cloud:c:x', [bot('c', 3)], { threads: [thread('t5', 'c')], asks: [{ threadId: 't5' }] }),
    ], { ...opts, lastState: true });
    expect(out.listed.map((r) => [r.bot.id, r.presence])).toEqual([['a', null], ['b', 'working'], ['c', 'needs-you']]);
  });

  it('lists every computer\'s groups with their own members, newest activity first', () => {
    const out = allBots([
      part('local', [bot('a', 1)], { groups: [group('g1', ['a'], 5)], here: true, live: true }),
      part('cloud', [bot('b', 2)], { groups: [group('g2', ['b'], 9), group('g3', ['b'], 1, { pinned: true })] }),
    ], opts);
    expect(out.groups.map((g) => [g.key, g.group.id, g.members.map((m) => m.id)])).toEqual([['cloud', 'g2', ['b']], ['local', 'g1', ['a']]]);
    expect(out.pinnedGroups.map((g) => g.group.id)).toEqual(['g3']);
  });
});
