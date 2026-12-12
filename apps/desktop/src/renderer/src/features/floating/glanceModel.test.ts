import { describe, expect, it } from 'vitest';
import { GRID, LONG_TURN_MS, chatsToLoad, cornerRadius, earSize, gridScrolls, islandSize, newsReason, onIsland, openWidth, rankCells, rankWakes, workState } from './glanceModel';

const notch = { notchWidth: 185, notchHeight: 32, band: 37, virtual: false };
const drawn = { notchWidth: 179, notchHeight: 32, band: 32, virtual: true };

describe('islandSize', () => {
  it('rests a point inside the housing and comes out to the menu bar either side of it', () => {
    expect(islandSize(notch, 'rest')).toEqual({ width: 183, height: 31 });
    expect(islandSize(notch, 'awake')).toEqual({ width: 269, height: 37 });
    expect(islandSize(notch, 'awake', { nudge: true })).toEqual({ width: 291, height: 37 });
    expect(islandSize(notch, 'open', { content: 200 })).toEqual({ width: 432, height: 237 });
    expect(islandSize(notch, 'open', { content: 2000 }).height).toBe(660);
  });
  it('draws the whole housing at rest on a screen without one', () => {
    expect(islandSize(drawn, 'rest')).toEqual({ width: 179, height: 32 });
    expect(islandSize(drawn, 'awake')).toEqual({ width: 263, height: 32 });
  });
});

describe('corners and ears', () => {
  it('grows the bottom corners with the height as the panel drops', () => {
    expect(cornerRadius(notch, 37, 237)).toBe(14);
    expect(cornerRadius(notch, 137, 237)).toBe(22);
    expect(cornerRadius(notch, 237, 237)).toBe(30);
    expect(cornerRadius(drawn, 32, 232)).toBe(12);
  });
  it('shows no ears inside the housing and full ones once past it', () => {
    expect(earSize(notch, 183)).toBe(0);
    expect(earSize(notch, 195)).toBe(5);
    expect(earSize(notch, 269)).toBe(10);
    expect(earSize(drawn, 179)).toBe(10);
  });
});

describe('onIsland', () => {
  it('takes the live shape with a little slack, and a wider margin once open', () => {
    const awake = { width: 269, height: 37 };
    expect(onIsland({ x: 280, y: 20 }, notch, awake, false)).toBe(true);
    expect(onIsland({ x: 280 + 134 + 10 + 2, y: 5 }, notch, awake, false)).toBe(true);
    expect(onIsland({ x: 280, y: 37 + 8 }, notch, awake, false)).toBe(false);
    expect(onIsland({ x: 280, y: 37 + 8 }, notch, awake, true)).toBe(true);
    expect(onIsland({ x: 280, y: 2 }, notch, { width: 0, height: 0 }, false)).toBe(false);
  });
});

describe('ranking', () => {
  it('puts questions first, then approvals, other asks and news, the newest first within each', () => {
    const w = (key: string, reason: Parameters<typeof rankWakes>[0][number]['reason'], at: number) => ({ key, botId: key, botName: key, reason, at });
    expect(rankWakes([w('a', 'finished', 5), w('b', 'approval', 1), w('c', 'question', 1), w('d', 'question', 3)]).map((x) => x.key)).toEqual(['d', 'c', 'b', 'a']);
  });
  it('ranks a plain reply below every other wake', () => {
    const w = (key: string, reason: Parameters<typeof rankWakes>[0][number]['reason'], at: number) => ({ key, botId: key, botName: key, reason, at });
    expect(rankWakes([w('r', 'replied', 9), w('o', 'routine', 1), w('f', 'finished', 1), w('x', 'failed', 1)]).map((x) => x.key)).toEqual(['x', 'f', 'o', 'r']);
  });
  it('wakes for every unread reply, naming why', () => {
    expect(newsReason({ failed: false, routine: false, runMs: 0 })).toBe('replied');
    expect(newsReason({ failed: false, routine: false, runMs: LONG_TURN_MS - 1 })).toBe('replied');
    expect(newsReason({ failed: false, routine: false, runMs: LONG_TURN_MS })).toBe('finished');
    expect(newsReason({ failed: false, routine: true, runMs: 0 })).toBe('routine');
    expect(newsReason({ failed: true, routine: true, runMs: LONG_TURN_MS })).toBe('failed');
  });
  it('orders the panel by what each bot is doing, then by name', () => {
    const c = (name: string, state: Parameters<typeof rankCells>[0][number]['state']) => ({ botId: name, name, state, at: 0 });
    expect(rankCells([c('Zed', 'idle'), c('Amy', 'idle'), c('Bo', 'working'), c('Cy', 'question'), c('Di', 'replied')]).map((x) => x.name)).toEqual(['Cy', 'Bo', 'Di', 'Amy', 'Zed']);
  });
  it('reads a live turn as replying, thinking or working', () => {
    expect(workState('typing')).toBe('replying');
    expect(workState('thinking')).toBe('thinking');
    expect(workState('tool')).toBe('working');
  });
});

describe('gridScrolls', () => {
  it('scrolls the bots only when they need more than four rows', () => {
    const width = openWidth(notch);
    const perRow = Math.floor((width - 2 * GRID.pad + GRID.gap) / (GRID.cell + GRID.gap));
    expect(perRow).toBe(7);
    expect(gridScrolls(9, width)).toBe(false);
    expect(gridScrolls(4 * perRow, width)).toBe(false);
    expect(gridScrolls(4 * perRow + 1, width)).toBe(true);
  });
});

describe('chatsToLoad', () => {
  const waiting = { id: 'a', status: 'waiting' };
  const idle = { id: 'b', status: 'idle' };
  const room = { id: 'c', status: 'waiting', source: 'group' };
  const step = { id: 'd', status: 'waiting', workflow: { id: 'wf', runId: 'run_1' } };
  const entry = (o: { loaded?: boolean; loading?: boolean } = {}) => ({ loaded: false, loading: false, ...o });

  it('fetches a waiting chat once, however often the store changes before it is in', () => {
    const asked = new Set<string>();
    expect(chatsToLoad([waiting, idle, room, step], {}, asked)).toEqual(['a']);
    expect(chatsToLoad([waiting, idle, room], { a: entry() }, asked)).toEqual([]);
    expect(chatsToLoad([waiting, idle, room], { a: entry({ loading: true }) }, asked)).toEqual([]);
  });
  it('leaves a failed fetch alone rather than asking again on every change', () => {
    const asked = new Set<string>();
    chatsToLoad([waiting], {}, asked);
    for (let i = 0; i < 5; i++) expect(chatsToLoad([waiting], { a: entry() }, asked)).toEqual([]);
  });
  it('fetches again once a loaded chat is marked stale', () => {
    const asked = new Set<string>();
    chatsToLoad([waiting], {}, asked);
    expect(chatsToLoad([waiting], { a: entry({ loaded: true }) }, asked)).toEqual([]);
    expect(chatsToLoad([waiting], { a: entry() }, asked)).toEqual(['a']);
  });
  it('fetches several waiting chats in one pass, and none of them twice', () => {
    const asked = new Set<string>();
    const two = [waiting, { id: 'd', status: 'waiting' }];
    expect(chatsToLoad(two, {}, asked)).toEqual(['a', 'd']);
    expect(chatsToLoad(two, { a: entry({ loading: true }), d: entry() }, asked)).toEqual([]);
  });
});
