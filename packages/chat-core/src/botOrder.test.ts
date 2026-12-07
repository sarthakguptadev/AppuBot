import { describe, expect, it } from 'vitest';
import { BotSchema } from '@appubot/protocol';
import { ORDER_STEP, byPlace, moveTo, placeBetween, placeOf, type Placed } from './botOrder';

const list = (...places: number[]): Placed[] => places.map((place, i) => ({ id: String.fromCharCode(97 + i), place }));
const apply = (l: Placed[], changes: { id: string; order: number }[]): string[] =>
  l.map((e) => ({ ...e, place: changes.find((c) => c.id === e.id)?.order ?? e.place })).sort((a, b) => a.place - b.place).map((e) => e.id);

describe('a bot\'s place', () => {
  it('is where it was dragged, else when it was made', () => {
    expect(placeOf({ createdAt: 50 })).toBe(50);
    expect(placeOf({ createdAt: 50, order: 7 })).toBe(7);
    expect(placeOf({ createdAt: 50, order: Number.NaN })).toBe(50);
  });

  it('sorts by place, then by when it was made, then by id', () => {
    const bots = [{ id: 'c', createdAt: 3 }, { id: 'b', createdAt: 9, order: 1 }, { id: 'a', createdAt: 3 }, { id: 'd', createdAt: 2, order: 3 }];
    expect([...bots].sort(byPlace).map((b) => b.id)).toEqual(['b', 'd', 'a', 'c']);
  });

  it('reads saved bots without one, and drops one that is not a number', () => {
    const saved = { id: 'b1', name: 'N', slug: 'n', providerId: 'p', workspace: '/w', createdAt: 1, updatedAt: 1 };
    expect(BotSchema.parse(saved).order).toBeUndefined();
    expect(BotSchema.parse({ ...saved, order: 12.5 }).order).toBe(12.5);
    expect(BotSchema.parse({ ...saved, order: 'top' }).order).toBeUndefined();
  });
});

describe('a key between two', () => {
  it('is halfway, or a step past an end', () => {
    expect(placeBetween(10, 20)).toBe(15);
    expect(placeBetween(undefined, 20)).toBe(20 - ORDER_STEP);
    expect(placeBetween(10, undefined)).toBe(10 + ORDER_STEP);
    expect(placeBetween(undefined, undefined)).toBe(0);
  });

  it('is none when nothing fits between them', () => {
    expect(placeBetween(5, 5)).toBeNull();
    expect(placeBetween(1, 1 + Number.EPSILON)).toBeNull();
    expect(placeBetween(9, 3)).toBeNull();
  });
});

describe('moving a bot', () => {
  const l = list(100, 200, 300, 400);

  it('writes only the moved bot\'s key, between its new neighbours', () => {
    expect(moveTo(l, 3, 1)).toEqual([{ id: 'd', order: 150 }]);
    expect(moveTo(l, 0, 3)).toEqual([{ id: 'a', order: 350 }]);
    expect(apply(l, moveTo(l, 3, 1))).toEqual(['a', 'd', 'b', 'c']);
  });

  it('goes to the top and to the bottom', () => {
    expect(moveTo(l, 2, 0)).toEqual([{ id: 'c', order: 100 - ORDER_STEP }]);
    expect(moveTo(l, 1, 4)).toEqual([{ id: 'b', order: 400 + ORDER_STEP }]);
    expect(apply(l, moveTo(l, 1, 4))).toEqual(['a', 'c', 'd', 'b']);
  });

  it('writes nothing when it lands where it was, or off the list', () => {
    expect(moveTo(l, 1, 1)).toEqual([]);
    expect(moveTo(l, 1, 2)).toEqual([]);
    expect(moveTo(l, 5, 0)).toEqual([]);
    expect(moveTo(l, 0, 9)).toEqual([]);
  });

  it('gives every bot a fresh key when its neighbours share one (two made in the same moment)', () => {
    const same = list(100, 100, 100);
    const changes = moveTo(same, 2, 1);
    expect(apply(same, changes)).toEqual(['a', 'c', 'b']);
    expect(changes.map((c) => c.id)).toEqual(['c', 'b']);
  });

  it('keeps working after many drops into the same gap', () => {
    let cur = list(1_765_000_000_000, 1_765_000_000_001, 1_765_000_000_002);
    for (let i = 0; i < 80; i++) {
      const changes = moveTo(cur, 2, 1);
      expect(changes.length).toBeGreaterThan(0);
      const ids = apply(cur, changes);
      expect(ids[1]).toBe(cur[2]!.id);
      cur = ids.map((id) => ({ id, place: changes.find((c) => c.id === id)?.order ?? cur.find((e) => e.id === id)!.place }));
    }
  });

  it('places a bot among another computer\'s, writing only to its own', () => {
    const all: Placed[] = [{ id: 'mac/a', place: 10 }, { id: 'cloud/x', place: 20 }, { id: 'mac/b', place: 30 }, { id: 'cloud/y', place: 40 }];
    expect(moveTo(all, 3, 0)).toEqual([{ id: 'cloud/y', order: 10 - ORDER_STEP }]);
    expect(moveTo(all, 0, 2)).toEqual([{ id: 'mac/a', order: 25 }]);
  });
});
