import { describe, expect, it } from 'vitest';
import { afterDelete, lastKey, readLast, writeLast } from './lastWorkflow';

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

it('after a delete: the one now in its place in the list, the last one when it was the last, else none', () => {
  expect(afterDelete('b', ['a', 'b', 'c'])).toBe('c');
  expect(afterDelete('c', ['a', 'b', 'c'])).toBe('b');
  expect(afterDelete('c', ['c'])).toBeUndefined();
});

describe('the last workflow on screen', () => {
  it('is kept per computer', () => {
    const s = memory();
    writeLast(s, 'mac', 'a');
    expect(readLast(s, 'mac')).toBe('a');
    expect(readLast(s, 'cloud')).toBeUndefined();
    expect(s.m.has(lastKey('mac'))).toBe(true);
  });

  it('is not kept by a storage that throws, which breaks nothing', () => {
    const bad = { getItem: () => { throw new Error('no'); }, setItem: () => { throw new Error('no'); } };
    expect(readLast(bad, 'mac')).toBeUndefined();
    expect(() => writeLast(bad, 'mac', 'a')).not.toThrow();
  });
});
