/** An Excel workbook (.xlsx): a bold header row that stays put while you scroll, columns as wide as what is in them. */
import writeXlsxFile, { type Cell, type Row } from 'write-excel-file/node';
import { cellText } from './format';
import type { SheetView } from './html';

const HEADER = { fontWeight: 'bold', backgroundColor: '#F3F3F3', bottomBorderStyle: 'thin', bottomBorderColor: '#CCCCCC' } as const;

function cell(v: unknown): Cell {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : { value: v, type: Date, format: v.getUTCHours() || v.getUTCMinutes() ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd' };
  const s = String(v);
  return s.startsWith('=') && s.length > 1 ? { value: s, type: 'Formula' } : s;
}

/** a column's width in characters: as wide as its widest cell among the first rows, within reason */
function width(sheet: SheetView, i: number): number {
  let w = (sheet.columns[i] ?? '').length;
  for (const r of sheet.rows.slice(0, 500)) w = Math.max(w, cellText(r[i]).length);
  return Math.max(8, Math.min(60, w + 2));
}

export async function writeXlsx(sheets: SheetView[]): Promise<Buffer> {
  const out = sheets.map((s) => {
    const n = Math.max(s.columns.length, ...s.rows.map((r) => r.length), 1);
    const data: Row[] = [];
    if (s.columns.length) data.push(Array.from({ length: n }, (_, i) => ({ value: s.columns[i] ?? '', ...HEADER })));
    for (const r of s.rows) data.push(Array.from({ length: n }, (_, i) => cell(r[i])));
    if (!data.length) data.push([null]);
    return { sheet: s.name, data, columns: Array.from({ length: n }, (_, i) => ({ width: width(s, i) })), ...(s.columns.length ? { stickyRowsCount: 1 } : {}) };
  });
  return (await writeXlsxFile(out).toBuffer()) as Buffer;
}
