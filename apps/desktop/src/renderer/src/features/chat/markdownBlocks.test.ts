import { describe, expect, it } from 'vitest';
import { markdownBlocks } from './markdownBlocks';

const join = (b: string[]) => b.join('');

describe('markdownBlocks', () => {
  it('cuts at blank lines before a new top-level block, and gives the text back whole', () => {
    const text = '# Title\n\nFirst paragraph\nstill it.\n\nSecond one.\n\n- a\n- b\n\nAfter the list.';
    const b = markdownBlocks(text);
    // (never cut before a list item: a list stays with the block before it)
    expect(b).toEqual(['# Title\n\n', 'First paragraph\nstill it.\n\n', 'Second one.\n\n- a\n- b\n\n', 'After the list.']);
    expect(join(b)).toBe(text);
  });

  it('keeps a list that goes on after blank lines, and its indented continuations, together', () => {
    const text = '1. one\n\n2. two\n\n   more of two\n\n3. three';
    expect(markdownBlocks(text)).toEqual([text]);
  });

  it('never cuts inside a fenced code block or a maths block', () => {
    const text = 'Intro\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter\n\n$$\nx = 1\n\ny = 2\n$$\n\nEnd';
    const b = markdownBlocks(text);
    expect(b).toEqual(['Intro\n\n', '```js\nconst a = 1;\n\nconst b = 2;\n```\n\n', 'After\n\n', '$$\nx = 1\n\ny = 2\n$$\n\n', 'End']);
    expect(join(b)).toBe(text);
  });

  it('keeps an unclosed fence (a reply still writing its code) in the last block', () => {
    const text = 'Here:\n\n```py\nprint(1)\n\nprint(2)';
    expect(markdownBlocks(text)).toEqual(['Here:\n\n', '```py\nprint(1)\n\nprint(2)']);
  });

  it('leaves quotes, and text with reference links or footnotes, whole', () => {
    expect(markdownBlocks('> a\n\n> b')).toEqual(['> a\n\n> b']);
    const refs = 'See [the docs][d].\n\nMore.\n\n[d]: https://example.com';
    expect(markdownBlocks(refs)).toEqual([refs]);
    const notes = 'A claim[^1].\n\nMore.\n\n[^1]: Source.';
    expect(markdownBlocks(notes)).toEqual([notes]);
  });

  it('only grows at the end as text is appended, so the blocks before stay the same', () => {
    const full = 'One.\n\nTwo.\n\n```\ncode\n```\n\nThree and more.';
    let before: string[] = [];
    for (let n = 1; n <= full.length; n++) {
      const b = markdownBlocks(full.slice(0, n));
      expect(join(b)).toBe(full.slice(0, n));
      // every block but the last one before is unchanged now
      expect(b.slice(0, Math.max(0, before.length - 1))).toEqual(before.slice(0, -1));
      before = b;
    }
  });

  it('handles empty text', () => {
    expect(markdownBlocks('')).toEqual(['']);
  });
});
