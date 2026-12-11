import { describe, expect, it } from 'vitest';
import { readTable, tableCsv, tableMarkdown, type TableNode } from './tableCopy';

const t = (value: string): TableNode => ({ type: 'text', value });
const el = (tagName: string, children: TableNode[], properties?: Record<string, unknown>): TableNode => ({ type: 'element', tagName, children, ...(properties ? { properties } : {}) });
const cell = (tag: 'th' | 'td', value: string | TableNode[], align?: string) => el(tag, typeof value === 'string' ? [t(value)] : value, align ? { align } : undefined);

const table = el('table', [
  el('thead', [el('tr', [cell('th', 'Name'), cell('th', 'Qty', 'right'), cell('th', 'Note', 'center')])]),
  el('tbody', [
    el('tr', [cell('td', 'Apples'), cell('td', '3'), cell('td', [t('ripe, '), el('strong', [t('red')])])]),
    el('tr', [cell('td', 'Pipe | here'), cell('td', '12')]),
  ]),
]);

describe('readTable', () => {
  it('reads the header, rows and alignments, padding short rows', () => {
    expect(readTable(table)).toEqual({
      head: ['Name', 'Qty', 'Note'],
      rows: [['Apples', '3', 'ripe, red'], ['Pipe | here', '12', '']],
      align: [null, 'right', 'center'],
    });
  });

  it('takes alignment from an inline style too, and flattens line breaks', () => {
    const x = el('table', [el('tr', [cell('th', 'A', undefined)]), el('tr', [el('td', [t('one'), el('br', []), t('two')])])]);
    (x.children![0]!.children![0]!).properties = { style: 'text-align: left' };
    expect(readTable(x)).toEqual({ head: ['A'], rows: [['one two']], align: ['left'] });
  });

  it('gives nothing for a table with no rows', () => {
    expect(readTable(el('table', []))).toEqual({ head: [], rows: [], align: [] });
  });
});

describe('tableMarkdown', () => {
  it('writes pipes, keeps alignment and escapes pipes in cells', () => {
    expect(tableMarkdown(readTable(table))).toBe([
      '| Name | Qty | Note |',
      '| --- | ---: | :---: |',
      '| Apples | 3 | ripe, red |',
      '| Pipe \\| here | 12 |  |',
    ].join('\n'));
  });

  it('is empty for an empty table', () => {
    expect(tableMarkdown({ head: [], rows: [], align: [] })).toBe('');
  });
});

describe('tableCsv', () => {
  it('quotes fields with commas, quotes and line breaks', () => {
    expect(tableCsv({ head: ['a', 'b'], rows: [['x, y', 'say "hi"'], ['plain', 'two\nlines']], align: [] })).toBe(
      'a,b\r\n"x, y","say ""hi"""\r\nplain,"two\nlines"',
    );
  });

  it('reads a whole table', () => {
    expect(tableCsv(readTable(table))).toBe('Name,Qty,Note\r\nApples,3,"ripe, red"\r\nPipe | here,12,');
  });
});
