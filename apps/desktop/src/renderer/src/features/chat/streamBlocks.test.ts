import { describe, expect, it } from 'vitest';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { streamBlocks } from './streamBlocks';
import { StreamingMarkdown, markdownTree } from './Markdown';

const REPLY = [
  '# Trip plan',
  '',
  'Here is the plan for **Saturday**, with a [map](https://example.com/map) and `inline code`.',
  '',
  '1. Pack the bags',
  '2. Book the train',
  '',
  '3. Leave at 8',
  '',
  '- a tight list',
  '- with two items',
  '  that wraps',
  '',
  '    indented code',
  '',
  '    more of it',
  '',
  '> [!NOTE]',
  '> A note that runs',
  '',
  '> and a quote after a blank line',
  '',
  'A paragraph with a list right under it',
  '- tight under the paragraph',
  '',
  '- loose after a blank line',
  '  - nested',
  '',
  '    - nested after a blank',
  '',
  '* another list',
  '',
  '1) ordered',
  '',
  '2) and loose',
  '',
  '| Day | Where |',
  '| --- | --- |',
  '| Sat | Pune |',
  '',
  '```ts',
  'const a = 1;',
  '',
  '',
  'const b = 2;',
  '```',
  '',
  '~~~',
  '```',
  '',
  'still code',
  '~~~',
  '',
  'Setext heading',
  '===',
  '',
  '---',
  '',
  '- [x] done',
  '- [ ] not yet',
  '',
  'The end.',
].join('\n');

const html = (el: ReactElement) => renderToStaticMarkup(el).replace(/>\s+</g, '><');
const whole = (text: string) => html(markdownTree(text, false));
const streamed = (text: string) => html(createElement(StreamingMarkdown, { text, math: false }));

describe('a streaming reply in blocks', () => {
  it('cuts only where a block ends, and the blocks join back into the text', () => {
    const blocks = streamBlocks(REPLY);
    expect(blocks.join('\n')).toBe(REPLY);
    expect(blocks.length).toBeGreaterThanOrEqual(13);
    expect(blocks.find((b) => b.startsWith('A paragraph'))).toContain('    - nested after a blank');
    expect(blocks.find((b) => b.includes('const a = 1;'))).toContain('const b = 2;');
    expect(blocks.find((b) => b.startsWith('1. Pack'))).toContain('3. Leave at 8');
    expect(blocks.find((b) => b.includes('    indented code'))).toContain('    more of it');
    expect(blocks.find((b) => b.startsWith('~~~'))).toContain('still code');
  });

  it('keeps an open code fence or maths block with everything after it', () => {
    expect(streamBlocks('Intro\n\n```py\nx = 1\n\ny = 2')).toEqual(['Intro\n', '```py\nx = 1\n\ny = 2']);
    expect(streamBlocks('Intro\n\n$$\na = b\n\nc = d\n$$\n\nAfter')).toEqual(['Intro\n', '$$\na = b\n\nc = d\n$$\n', 'After']);
  });

  it('stays one block when link definitions, footnotes or HTML blocks reach across it', () => {
    for (const text of ['See [the docs][d].\n\nMore.\n\n[d]: https://example.com', 'A claim[^1].\n\nMore.\n\n[^1]: The source.', '<!-- a note\n\nstill the note -->\n\nText']) {
      expect(streamBlocks(text)).toEqual([text]);
    }
  });

  it('draws the same page as the whole text parsed at once, at every point of the stream', () => {
    for (let n = 1; n <= REPLY.length; n += 3) {
      const text = REPLY.slice(0, n);
      expect(streamed(text), text).toBe(whole(text));
    }
  });

  it('gives React the same elements for the blocks already done', () => {
    const at = (text: string) => (StreamingMarkdown({ text, math: false }).props as { children: [ReactElement[], ReactElement] }).children[0];
    const first = at(REPLY.slice(0, 400));
    const later = at(REPLY.slice(0, 600));
    expect(first.length).toBeGreaterThan(3);
    for (let i = 0; i < first.length - 1; i++) expect((later[i]!.props as { children: unknown }).children).toBe((first[i]!.props as { children: unknown }).children);
  });
});
