import { describe, expect, it } from 'vitest';
import { collapse, diffLines, diffStats } from './diff';

const lines = (n: number, at?: { line: number; text: string }) =>
  Array.from({ length: n }, (_, i) => (at && i + 1 === at.line ? at.text : `l${i + 1}`)).join('\n');

describe('diffLines', () => {
  it('shows one changed line, with numbers on context, deletions and additions', () => {
    const diff = diffLines('a\nb\nc\n', 'a\nB\nc\n');
    expect(diff).toEqual([
      { kind: 'ctx', text: 'a', oldNo: 1, newNo: 1 },
      { kind: 'del', text: 'b', oldNo: 2 },
      { kind: 'add', text: 'B', newNo: 2 },
      { kind: 'ctx', text: 'c', oldNo: 3, newNo: 3 },
    ]);
  });

  it('treats a missing or empty old file as all additions, and an empty new file as all deletions', () => {
    expect(diffLines(null, 'a\nb')).toEqual([
      { kind: 'add', text: 'a', newNo: 1 },
      { kind: 'add', text: 'b', newNo: 2 },
    ]);
    expect(diffLines('', 'a')).toEqual([{ kind: 'add', text: 'a', newNo: 1 }]);
    expect(diffLines('a\nb', '')).toEqual([
      { kind: 'del', text: 'a', oldNo: 1 },
      { kind: 'del', text: 'b', oldNo: 2 },
    ]);
  });

  it('ignores a trailing newline by itself', () => {
    expect(diffLines('a', 'a\n')).toEqual([{ kind: 'ctx', text: 'a', oldNo: 1, newNo: 1 }]);
    expect(diffLines(null, '')).toEqual([]);
  });

  it('replaces the whole file when the line grid would be too large', () => {
    const oldText = Array.from({ length: 700 }, (_, i) => `old${i}`).join('\n');
    const newText = Array.from({ length: 700 }, (_, i) => `new${i}`).join('\n');
    const diff = diffLines(oldText, newText);
    expect(diff).toHaveLength(1400);
    expect(diff.slice(0, 700).every((l) => l.kind === 'del')).toBe(true);
    expect(diff.slice(700).every((l) => l.kind === 'add')).toBe(true);
    expect(diffStats(diff)).toEqual({ added: 700, removed: 700 });
  });
});

describe('collapse', () => {
  it('keeps three lines of context around a change in a 20-line file', () => {
    const diff = diffLines(lines(20), lines(20, { line: 11, text: 'changed' }));
    const rows = collapse(diff);
    expect(rows.map((r) => r.kind)).toEqual([
      'gap', 'ctx', 'ctx', 'ctx', 'del', 'add', 'ctx', 'ctx', 'ctx', 'gap',
    ]);
    expect(rows[0]).toEqual({ kind: 'gap', count: 7 });
    expect(rows.at(-1)).toEqual({ kind: 'gap', count: 6 });
  });

  it('with no context, keeps only the changed lines', () => {
    const diff = diffLines(lines(20), lines(20, { line: 11, text: 'changed' }));
    const rows = collapse(diff, 0);
    expect(rows.map((r) => r.kind)).toEqual(['gap', 'del', 'add', 'gap']);
  });

  it('collapses an unchanged file into one gap', () => {
    expect(collapse(diffLines('a\nb', 'a\nb'))).toEqual([{ kind: 'gap', count: 2 }]);
  });
});

describe('diffStats', () => {
  it('counts additions and deletions and ignores context', () => {
    expect(diffStats(diffLines('a\nb\nc\n', 'a\nB\nc\n'))).toEqual({ added: 1, removed: 1 });
    expect(diffStats(diffLines('a\nb', 'a\nb'))).toEqual({ added: 0, removed: 0 });
  });
});
