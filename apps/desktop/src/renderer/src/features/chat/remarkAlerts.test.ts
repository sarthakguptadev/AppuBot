import { describe, expect, it } from 'vitest';
import { remarkAlerts, type AlertKind, ALERT_KINDS } from './remarkAlerts';

interface Node {
  type: string;
  value?: string;
  children?: Node[];
  data?: { hProperties?: Record<string, unknown> };
}

function blockquote(text: string, extra: Node[] = [], props?: Record<string, unknown>): Node {
  return {
    type: 'blockquote',
    ...(props ? { data: { hProperties: props } } : {}),
    children: [{ type: 'paragraph', children: [{ type: 'text', value: text }, ...extra] }],
  };
}

function run(tree: Node): Node {
  remarkAlerts()(tree);
  return tree;
}

function alertOf(tree: Node): string | undefined {
  const quote = tree.children?.[0];
  return quote?.data?.hProperties?.['data-github-alert'] as string | undefined;
}

describe('remarkAlerts', () => {
  it('tags a note and removes the marker', () => {
    const tree = run({ type: 'root', children: [blockquote('[!NOTE]\nKeep it short.')] });
    const text = tree.children![0]!.children![0]!.children![0]!;
    expect(text.value).toBe('Keep it short.');
    expect(alertOf(tree)).toBe('note');
  });

  it('tags each kind, and treats case as irrelevant', () => {
    for (const kind of ALERT_KINDS) {
      const tree = run({ type: 'root', children: [blockquote(`[!${kind.toUpperCase()}]\n`)] });
      expect(alertOf(tree)).toBe(kind satisfies AlertKind);
    }
    const tip = run({ type: 'root', children: [blockquote('[!tip]')] });
    expect(alertOf(tip)).toBe('tip');
    expect(tip.children![0]!.children).toEqual([]);
  });

  it('leaves a marker with words on the same line, an unknown kind, and a following strong node', () => {
    const inline = { type: 'root', children: [blockquote('[!NOTE] inline words')] };
    expect(run(structuredClone(inline))).toEqual(inline);
    const unknown = { type: 'root', children: [blockquote('[!FOO]\nx')] };
    expect(run(structuredClone(unknown))).toEqual(unknown);
    const strong = { type: 'root', children: [blockquote('[!CAUTION]', [{ type: 'strong', children: [] }])] };
    expect(run(structuredClone(strong))).toEqual(strong);
  });

  it('removes a hard break after the marker and keeps properties already on the quote', () => {
    const tree = run({
      type: 'root',
      children: [blockquote('[!WARNING]', [{ type: 'break' }, { type: 'text', value: 'Careful' }], { class: 'keep' })],
    });
    const quote = tree.children![0]!;
    expect(quote.data?.hProperties).toEqual({ class: 'keep', 'data-github-alert': 'warning' });
    expect(quote.children![0]!.children).toEqual([{ type: 'text', value: 'Careful' }]);
  });

  it('finds a blockquote nested in a list', () => {
    const tree = run({
      type: 'root',
      children: [{ type: 'list', children: [{ type: 'listItem', children: [blockquote('[!IMPORTANT]\nNow')] }] }],
    });
    const quote = tree.children![0]!.children![0]!.children![0]!;
    expect(quote.data?.hProperties?.['data-github-alert']).toBe('important');
  });
});
