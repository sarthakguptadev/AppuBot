import { describe, expect, it } from 'vitest';
import { continueList, nestList, type DraftEdit } from './listEdit';

/** the draft after an edit, with | at the caret (or [ ] around a selection) */
function apply(text: string, e: DraftEdit | null): string | null {
  if (!e) return null;
  const out = text.slice(0, e.start) + e.text + text.slice(e.end);
  return e.selStart === e.selEnd ? `${out.slice(0, e.selStart)}|${out.slice(e.selStart)}` : `${out.slice(0, e.selStart)}[${out.slice(e.selStart, e.selEnd)}]${out.slice(e.selEnd)}`;
}
/** a draft written with | at the caret */
const at = (draft: string) => { const i = draft.indexOf('|'); return [draft.replace('|', ''), i, i] as const; };
const enter = (draft: string) => { const [t, s, e] = at(draft); return apply(t, continueList(t, s, e)); };

describe('lists in the composer', () => {
  it('starts the next item with the same marker', () => {
    expect(enter('Plan:\n- venue|')).toBe('Plan:\n- venue\n- |');
    expect(enter('* one|')).toBe('* one\n* |');
    expect(enter('  + nested|')).toBe('  + nested\n  + |');
  });

  it('counts on, and the numbers below move up by one', () => {
    expect(enter('1. venue|')).toBe('1. venue\n2. |');
    expect(enter('3) budget|')).toBe('3) budget\n4) |');
    expect(enter('1. venue|\n2. budget\n   - in rupees\n3. invite\n\nAfter')).toBe('1. venue\n2. |\n3. budget\n   - in rupees\n4. invite\n\nAfter');
  });

  it('carries the words after the caret into the new item', () => {
    expect(enter('- book |the hall')).toBe('- book \n- |the hall');
  });

  it('starts a task with a fresh box', () => {
    expect(enter('- [x] venue|')).toBe('- [x] venue\n- [ ] |');
  });

  it('leaves the list from an empty item', () => {
    expect(enter('- venue\n- |')).toBe('- venue\n|');
    expect(enter('1. venue\n2. |')).toBe('1. venue\n|');
  });

  it('keeps an ordinary new line outside a list, in a code block, on a rule and in the marker', () => {
    expect(enter('Hello|')).toBeNull();
    expect(enter('```\n- not a list|')).toBeNull();
    expect(enter('* * *|')).toBeNull();
    expect(enter('|- venue')).toBeNull();
  });

  it('nests the selected items under the one above, and back out', () => {
    const t = '1. venue\n2. budget\n3. invite';
    expect(apply(t, nestList(t, 12, 12, false))).toBe('1. venue\n   1. |budget\n3. invite');
    const deep = '1. venue\n   1. in Goa\n   2. near the airport\n4. invite';
    expect(apply(deep, nestList(deep, deep.length, deep.length, true))).toBe('1. venue\n   1. in Goa\n   2. near the airport\n2. invite|');
    const n = '- a\n  - b\n  - c';
    expect(apply(n, nestList(n, 4, n.length, true))).toBe('- a\n[- b\n- c]');
    expect(apply('- a', nestList('- a', 3, 3, true))).toBe('- a|');
  });

  it('leaves Tab alone away from a list', () => {
    expect(nestList('Hello', 2, 2, false)).toBeNull();
  });
});
