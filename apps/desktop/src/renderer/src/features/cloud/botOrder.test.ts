import { describe, expect, it } from 'vitest';
import type { Bot } from '@appubot/protocol';
import { waitingWith, withWaiting } from './botOrder';

const bot = (id: string, order?: number): Bot => ({ id, name: id, createdAt: 1, ...(order === undefined ? {} : { order }) } as Bot);

describe('places waiting for a computer not on screen', () => {
  it('keeps one per bot, and forgets a computer once it has none', () => {
    let w = waitingWith({}, 'cloud', 'a', 5);
    w = waitingWith(w, 'cloud', 'b', 7);
    expect(w).toEqual({ cloud: { a: 5, b: 7 } });
    w = waitingWith(w, 'cloud', 'a', 9);
    expect(w.cloud).toEqual({ a: 9, b: 7 });
    w = waitingWith(waitingWith(w, 'cloud', 'a', undefined), 'cloud', 'b', undefined);
    expect(w).toEqual({});
  });

  it('shows in the list meanwhile, over what the saved copy says', () => {
    const bots = [bot('a'), bot('b', 3)];
    expect(withWaiting(bots, undefined)).toBe(bots);
    expect(withWaiting(bots, { a: 10 }).map((b) => b.order)).toEqual([10, 3]);
    expect(withWaiting(bots, { b: 3 })[1]).toBe(bots[1]);
  });
});
