import { describe, expect, it } from 'vitest';
import { arrange, cardsOverlap, compact, settle } from './dashboard';

const box = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h });
const noOverlap = (cards: ReturnType<typeof box>[]) => cards.every((a, i) => cards.every((b, j) => i === j || !cardsOverlap(a, b)));

describe('dashboard layout', () => {
  it('lifts cards into the empty rows above them', () => {
    expect(compact([box('a', 0, 3, 4, 2)])[0]).toMatchObject({ y: 0 });
    const out = compact([box('a', 0, 0, 4, 2), box('b', 0, 6, 4, 2)]);
    expect(out.find((c) => c.id === 'b')).toMatchObject({ y: 2 });
  });
  it('settles a move without overlaps', () => {
    const out = settle([box('a', 0, 0, 6, 2), box('b', 0, 0, 6, 2)], 'b');
    expect(noOverlap(out)).toBe(true);
    expect(out.find((c) => c.id === 'b')).toMatchObject({ x: 0, y: 0 });
  });
  it('arranges: holes filled and a small gap at the end of a row closed', () => {
    const out = arrange([box('a', 0, 0, 5, 2), box('b', 5, 0, 5, 2), box('c', 0, 9, 4, 2)]);
    expect(noOverlap(out)).toBe(true);
    // b grows into the two columns left at the end of the row
    expect(out.find((c) => c.id === 'b')).toMatchObject({ x: 5, w: 7 });
    expect(out.find((c) => c.id === 'c')).toMatchObject({ y: 2 });
  });
});
