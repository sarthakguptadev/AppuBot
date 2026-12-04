/** A query's result, and the text a bot reads of it. */
import { cellText, dateText } from './format';

export interface Column { name: string; type: string; numeric: boolean }
export interface QueryResult { columns: Column[]; rows: unknown[][]; more: boolean }

/** a result as a bot reads it: a header line, then a row a line, cells split by " | " (`max` characters at most) */
export function resultText(r: QueryResult, max = 40_000): string {
  const cell = (v: unknown) => (v instanceof Date ? dateText(v) : v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : cellText(v).replace(/\s*\n\s*/g, ' '));
  const lines = [r.columns.map((c) => c.name).join(' | ')];
  let size = lines[0]!.length;
  let cut = false;
  for (const row of r.rows) {
    const line = row.map(cell).join(' | ');
    if (size + line.length > max) { cut = true; break; }
    lines.push(line);
    size += line.length + 1;
  }
  const shown = lines.length - 1;
  if (cut || r.more) lines.push(`(first ${shown} rows shown)`);
  return lines.join('\n');
}
