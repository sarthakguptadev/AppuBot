// A Markdown table in a reply, read back out of its tree so it can be copied whole: as Markdown (pipes, a dashed row
// under the header that keeps each column's alignment) or as CSV (RFC 4180: a field with a comma, quote or line break
// goes in quotes, its quotes doubled). A cell gives its words only; links and emphasis keep just the text.

export type CellAlign = 'left' | 'center' | 'right' | null;

export interface TableText {
  head: string[];
  rows: string[][];
  align: CellAlign[];
}

/** the slice of a hast node this reads (react-markdown hands one to each element) */
export interface TableNode {
  type?: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: TableNode[];
}

const text = (n: TableNode): string => (n.type === 'text' ? (n.value ?? '') : n.tagName === 'br' ? ' ' : (n.children ?? []).map(text).join(''));
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function alignOf(cell: TableNode): CellAlign {
  const p = cell.properties ?? {};
  const a = typeof p.align === 'string' ? p.align : typeof p.style === 'string' ? /text-align:\s*(\w+)/.exec(p.style)?.[1] : undefined;
  return a === 'left' || a === 'center' || a === 'right' ? a : null;
}

function rowsOf(n: TableNode, out: TableNode[] = []): TableNode[] {
  for (const c of n.children ?? []) {
    if (c.tagName === 'tr') out.push(c);
    else if (c.tagName === 'thead' || c.tagName === 'tbody' || c.tagName === 'tfoot') rowsOf(c, out);
  }
  return out;
}

const cellsOf = (tr: TableNode) => (tr.children ?? []).filter((c) => c.tagName === 'th' || c.tagName === 'td');

/** a table's header, body rows and column alignments; rows are padded or cut to the header's width */
export function readTable(table: TableNode): TableText {
  const [first, ...rest] = rowsOf(table);
  if (!first) return { head: [], rows: [], align: [] };
  const headCells = cellsOf(first);
  const width = headCells.length;
  const fit = (cells: string[]) => Array.from({ length: width }, (_, i) => cells[i] ?? '');
  return {
    head: headCells.map((c) => clean(text(c))),
    rows: rest.map((tr) => fit(cellsOf(tr).map((c) => clean(text(c))))),
    align: headCells.map(alignOf),
  };
}

const pipeCell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
const rule = (a: CellAlign) => (a === 'center' ? ':---:' : a === 'right' ? '---:' : a === 'left' ? ':---' : '---');

/** the table as GitHub-flavoured Markdown */
export function tableMarkdown({ head, rows, align }: TableText): string {
  if (!head.length) return '';
  const line = (cells: string[]) => `| ${cells.map(pipeCell).join(' | ')} |`;
  return [line(head), `| ${head.map((_, i) => rule(align[i] ?? null)).join(' | ')} |`, ...rows.map(line)].join('\n');
}

const csvField = (s: string) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** the table as CSV, the header as its first record */
export function tableCsv({ head, rows }: TableText): string {
  if (!head.length) return '';
  return [head, ...rows].map((r) => r.map(csvField).join(',')).join('\r\n');
}
