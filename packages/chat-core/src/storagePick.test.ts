import { describe, expect, it } from 'vitest';
import type { StorageEntry } from '@appubot/protocol';
import { firstStorageOrder, keepPicked, matchEntries, orderEntries, pickState, pickedOf, toggleAll, togglePick } from './storagePick';

const e = (id: string, bytes: number, at: number, more: Partial<StorageEntry> = {}): StorageEntry => ({ id, name: `${id}.pdf`, bytes, at, ...more });
const list = [e('a', 10, 3), e('b', 30, 1), e('c', 20, 2, { chat: 'Trip to Goa', botId: 'bot_ada' })];

describe('storage pick', () => {
  it('orders newest first or largest first', () => {
    expect(orderEntries(list, 'newest').map((x) => x.id)).toEqual(['a', 'c', 'b']);
    expect(orderEntries(list, 'largest').map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(firstStorageOrder('files')).toBe('newest');
    expect(firstStorageOrder('voice')).toBe('largest');
  });

  it('finds by name, chat title or bot name, every word', () => {
    const bot = (id: string) => (id === 'bot_ada' ? 'Ada' : undefined);
    expect(matchEntries(list, 'goa', bot).map((x) => x.id)).toEqual(['c']);
    expect(matchEntries(list, 'ada trip', bot).map((x) => x.id)).toEqual(['c']);
    expect(matchEntries(list, 'ada zzz', bot)).toEqual([]);
    expect(matchEntries(list, '  ', bot)).toHaveLength(3);
  });

  it('toggles one pick', () => {
    const one = togglePick(new Set(), 'a');
    expect([...one]).toEqual(['a']);
    expect([...togglePick(one, 'a')]).toEqual([]);
  });

  it('selects all of what is shown, and none once all are', () => {
    const shown = list.slice(0, 2);
    const kept = new Set(['c']);
    const all = toggleAll(kept, shown);
    expect([...all].sort()).toEqual(['a', 'b', 'c']);
    expect(pickState(all, shown)).toBe('all');
    const none = toggleAll(all, shown);
    expect([...none]).toEqual(['c']);
    expect(pickState(new Set(['a']), shown)).toBe('some');
    expect(pickState(new Set(), shown)).toBe('none');
  });

  it('drops picks that are gone', () => {
    expect([...keepPicked(new Set(['a', 'gone']), list)]).toEqual(['a']);
  });

  it('counts what the picked take and which are in use', () => {
    const agents = [e('codex', 100, 1, { inUse: true, bots: ['Ada', 'Ben'] }), e('kimi', 50, 1, { inUse: true, bots: ['Ben'] }), e('old', 5, 1)];
    const p = pickedOf(agents, new Set(['codex', 'kimi', 'old']));
    expect(p).toMatchObject({ count: 3, bytes: 155, bots: ['Ada', 'Ben'] });
    expect(p.inUse.map((x) => x.id)).toEqual(['codex', 'kimi']);
    expect(pickedOf(agents, new Set(['old']))).toMatchObject({ count: 1, bytes: 5, inUse: [], bots: [] });
  });
});
