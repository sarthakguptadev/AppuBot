import { describe, expect, it } from 'vitest';
import { NO_TRAIL, afterDelete, canStep, closeOthers, closeRight, closeTab, lastKey, moveTab, openTab, readLast, readTabs, replaceTab, shownTabs, step, tabsKey, visit, writeLast, writeTabs } from './tabsModel';

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

describe('open tabs', () => {
  it('a workflow opened joins the end of the row, once', () => {
    expect(openTab(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(openTab(['a', 'b', 'c'], 'a')).toEqual(['a', 'b', 'c']);
  });

  it('draws only workflows that exist, and always the one on screen', () => {
    expect(shownTabs(['a', 'gone', 'b', 'blank'], new Set(['a', 'b']), 'blank')).toEqual(['a', 'b', 'blank']);
  });

  it('a saved blank keeps its place under its new id', () => {
    expect(replaceTab(['a', 'blank', 'b'], 'blank', 'made')).toEqual(['a', 'made', 'b']);
    expect(replaceTab(['a', 'blank', 'made'], 'blank', 'made')).toEqual(['a', 'made']);
  });
});

describe('closing tabs', () => {
  it('closing the one on screen opens the next to its right, else the last left', () => {
    expect(closeTab(['a', 'b', 'c'], 'b', 'b')).toEqual({ ids: ['a', 'c'], open: 'c' });
    expect(closeTab(['a', 'b', 'c'], 'c', 'c')).toEqual({ ids: ['a', 'b'], open: 'b' });
  });

  it('closing another tab keeps the one on screen', () => {
    expect(closeTab(['a', 'b', 'c'], 'b', 'a')).toEqual({ ids: ['b', 'c'] });
  });

  it('never closes the last tab', () => {
    expect(closeTab(['a'], 'a', 'a')).toBeNull();
  });

  it('closes the others, and the ones to the right', () => {
    expect(closeOthers(['a', 'b', 'c'], 'a', 'b')).toEqual({ ids: ['b'], open: 'b' });
    expect(closeRight(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual({ ids: ['a', 'b'], open: 'b' });
    expect(closeRight(['a', 'b'], 'a', 'b')).toBeNull();
  });
});

describe('moving and deleting', () => {
  it('moves a tab to a place, the rest closing up', () => {
    expect(moveTab(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(moveTab(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(moveTab(['a', 'b', 'c'], 'b', 99)).toEqual(['a', 'c', 'b']);
    expect(moveTab(['a', 'b'], 'x', 0)).toEqual(['a', 'b']);
  });

  it('after a delete: the open tab to the right, then to the left, then the list, then none', () => {
    expect(afterDelete(['a', 'b', 'c'], 'b', ['a', 'b', 'c'])).toBe('c');
    expect(afterDelete(['a', 'b', 'c'], 'c', ['a', 'b', 'c'])).toBe('b');
    expect(afterDelete(['c'], 'c', ['a', 'b', 'c', 'd'])).toBe('d');
    expect(afterDelete(['c'], 'c', ['a', 'c'])).toBe('a');
    expect(afterDelete(['c'], 'c', ['c'])).toBeUndefined();
  });
});

describe('back and forward', () => {
  it('walks the workflows seen, skipping deleted ones, and a new choice drops what was ahead', () => {
    let t = visit(NO_TRAIL, 'b', 'a');
    expect(t).toEqual({ ids: ['a', 'b'], at: 1 });
    t = visit(t, 'c');
    const known = new Set(['a', 'c']);
    const back = step(t, -1, known)!;
    expect(back.ids[back.at]).toBe('a');
    expect(canStep(back, -1, known)).toBe(false);
    expect(step(back, 1, known)!.at).toBe(2);
    expect(visit(back, 'd')).toEqual({ ids: ['a', 'd'], at: 1 });
    expect(visit({ ids: ['a'], at: 0 }, 'c', 'b')).toEqual({ ids: ['a', 'b', 'c'], at: 2 });
  });
});

describe('kept between runs', () => {
  it('per computer, the tabs in order and the last workflow on screen', () => {
    const s = memory();
    writeTabs(s, 'mac', ['b', 'a']);
    writeLast(s, 'mac', 'a');
    expect(s.m.get(tabsKey('mac'))).toBe('b\na');
    expect(readTabs(s, 'mac')).toEqual(['b', 'a']);
    expect(readTabs(s, 'cloud')).toEqual([]);
    expect(readLast(s, 'mac')).toBe('a');
    expect(s.m.has(lastKey('mac'))).toBe(true);
  });

  it('a storage that throws keeps nothing and breaks nothing', () => {
    const bad = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(readTabs(bad, 'mac')).toEqual([]);
    expect(readLast(bad, 'mac')).toBeUndefined();
    expect(() => writeTabs(bad, 'mac', ['a'])).not.toThrow();
  });
});
