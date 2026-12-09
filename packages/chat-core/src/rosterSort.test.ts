import { describe, expect, it } from 'vitest';
import type { Bot, Thread } from '@appubot/protocol';
import { buildRoster, sortRosterRows } from './roster';

const bot = (id: string, name: string, extra: Partial<Bot> = {}): Bot => ({
  id, slug: id, name, emoji: '🤖', color: '#ee7944', shape: 'circle', job: '', instructions: '', providerId: 'claude-code', effort: 'medium', fast: false, workspace: `/w/${id}`,
  computerUse: true, autoApprove: 'safe', appsOff: [], pinned: false, chief: false, createdAt: 1_000, updatedAt: 1_000, ...extra,
});
const thread = (id: string, botId: string, updatedAt: number): Thread => ({
  id, botId, title: '', providerId: 'claude-code', cwd: '/w', status: 'idle', modes: [], models: [], efforts: [], fastAvailable: false, fast: false, commands: [], source: 'desktop',
  lastMessagePreview: 'hi', createdAt: updatedAt, updatedAt,
});

describe('sortRosterRows', () => {
  // creation order c, a, b — the order they were made in, before any rank
  const bots = [
    bot('c', 'Charlie', { createdAt: 300 }),
    bot('a', 'alpha', { createdAt: 100 }),
    bot('b', 'Bravo', { createdAt: 200 }),
  ];
  const threads = [thread('ta', 'a', 10), thread('tb', 'b', 30), thread('tc', 'c', 20)];
  const rows = buildRoster(bots, threads, { unread: { tc: true }, waiting: new Set() });

  it('manual: creation order stands in until a bot is dragged (its rank)', () => {
    expect(sortRosterRows(rows, 'manual').map((r) => r.bot.id)).toEqual(['a', 'b', 'c']);
    const ranked = buildRoster([bots[0], { ...bots[1]!, rank: 250 }, bots[2]], threads, { unread: {}, waiting: new Set() });
    expect(sortRosterRows(ranked, 'manual').map((r) => r.bot.id)).toEqual(['b', 'a', 'c']);
  });

  it('name: A–Z case-insensitive, manual order inside a tie', () => {
    expect(sortRosterRows(rows, 'name').map((r) => r.bot.id)).toEqual(['a', 'b', 'c']);
    const dup = buildRoster([bot('x', 'Same', { createdAt: 2, rank: 9 }), bot('y', 'same', { createdAt: 1, rank: 3 })], [], { unread: {}, waiting: new Set() });
    expect(sortRosterRows(dup, 'name').map((r) => r.bot.id)).toEqual(['y', 'x']);
  });

  it('recent: the bot whose latest thread moved last comes first', () => {
    expect(sortRosterRows(rows, 'recent').map((r) => r.bot.id)).toEqual(['b', 'c', 'a']);
  });

  it("unread: unread bots first, the rest keep the manual order", () => {
    expect(sortRosterRows(rows, 'unread').map((r) => r.bot.id)).toEqual(['c', 'a', 'b']);
  });
});
