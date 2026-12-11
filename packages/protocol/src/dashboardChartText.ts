/**
 * A chart written as text lines, the way a bot writes one, optionally inside a ```chart fence:
 *
 *   type: bar
 *   unit: USD
 *   month,Revenue,Costs
 *   Jan,1200,800
 *
 * Option lines come first (type, unit, stacked, horizontal; any other `key: value` line, such as a title, is skipped),
 * then comma-separated rows under a header row. The first column is the label and each other column a series; a
 * scatter takes x,y (or series,x,y), a sankey source,target,value, a candlestick date,open,high,low,close[,volume] and
 * a gantt name,start,end[,group]. Numbers may carry spaces, underscores, a leading currency sign, a trailing percent
 * sign or (in a quoted cell) comma thousands; a blank cell, a dash, n/a, null or none is a missing value.
 */
import { DASHBOARD_CHART_ROWS_MAX, DASHBOARD_CHART_TEXT_MAX } from './dashboard';

const TYPES = ['line', 'bar', 'area', 'pie', 'scatter', 'radar', 'funnel', 'sankey', 'candlestick', 'gantt'] as const;
const OPTIONS = new Set(['type', 'title', 'unit', 'stacked', 'horizontal']);
const OPTION = /^([a-z][\w-]*)\s*[:=]\s*(.*)$/i;
const MISSING = /^(-|–|—|n\/?a|null|none)?$/i;
const yes = (v: string | undefined): boolean => /^(true|yes|on|1)$/i.test(v?.trim() ?? '');
const name = (v: string | undefined, max = 40): string => (v ?? '').trim().slice(0, max);

/** a cell as a number: null when it marks a missing value, undefined when it isn't a number */
export function chartNumber(raw: string): number | null | undefined {
  const t = raw.trim();
  if (MISSING.test(t)) return null;
  let s = t.replace(/[\s_]/g, '').replace(/^([-+]?)[$€£¥₹]/, '$1').replace(/%$/, '');
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : undefined;
}

/** a row's cells, split on commas outside double quotes */
function cells(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && !cur.trim()) { quoted = true; cur = ''; }
    else if (ch === ',') { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** The chart's data from its text lines, for the chart schema to check; throws with what's wrong when it can't be read. */
export function chartFromText(text: string): Record<string, unknown> {
  if (text.length > DASHBOARD_CHART_TEXT_MAX) throw new Error(`chart text is ${DASHBOARD_CHART_TEXT_MAX.toLocaleString('en-US')} characters at most`);
  let lines = text.replace(/\r/g, '').split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (first >= 0 && lines[first]!.trim().startsWith('```')) {
    lines = lines.slice(first + 1);
    const end = lines.findIndex((l) => l.trim().startsWith('```'));
    if (end >= 0) lines = lines.slice(0, end);
  }
  const opts: Record<string, string> = {};
  const rows: string[][] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = rows.length ? null : OPTION.exec(line);
    if (m && (OPTIONS.has(m[1]!.toLowerCase()) || !line.includes(','))) { opts[m[1]!.toLowerCase()] = m[2]!.trim(); continue; }
    rows.push(cells(line));
  }
  const type = opts.type?.toLowerCase() as (typeof TYPES)[number] | undefined;
  if (!type) throw new Error('start with a type line, e.g. "type: line"');
  if (!TYPES.includes(type)) throw new Error(`"${opts.type}" isn't a chart type (${TYPES.join(', ')})`);
  const [header, ...data] = rows;
  if (!header || !data.length) throw new Error('give a header row and one data row at least, comma-separated');
  if (data.length > DASHBOARD_CHART_ROWS_MAX) throw new Error(`a chart takes ${DASHBOARD_CHART_ROWS_MAX.toLocaleString('en-US')} data rows at most`);
  const num = (row: string[], i: number, col: number): number | null => {
    const v = chartNumber(row[col] ?? '');
    if (v === undefined) throw new Error(`"${row[col]}" in data row ${i + 1} isn't a number`);
    return v;
  };
  const must = (row: string[], i: number, col: number): number => {
    const v = num(row, i, col);
    if (v === null) throw new Error(`data row ${i + 1} is missing its ${header[col] || `column ${col + 1}`}`);
    return v;
  };
  const out: Record<string, unknown> = {
    type,
    ...(opts.unit ? { unit: opts.unit.slice(0, 16) } : {}),
    ...(yes(opts.stacked) ? { stacked: true } : {}),
    ...(yes(opts.horizontal) ? { horizontal: true } : {}),
  };
  switch (type) {
    case 'scatter': {
      const named = header.length >= 3;
      const [xi, yi] = named ? [1, 2] : [0, 1];
      const series = new Map<string, [number, number][]>();
      data.forEach((r, i) => {
        const x = num(r, i, xi);
        const y = num(r, i, yi);
        if (x === null || y === null) return;
        const key = named ? name(r[0]) : name(header[yi]) || 'Points';
        series.set(key, [...(series.get(key) ?? []), [x, y]]);
      });
      return { ...out, axes: { x: name(header[xi]), y: name(header[yi]) }, series: [...series].map(([n, points]) => ({ name: n, values: [], points })) };
    }
    case 'sankey':
      return { ...out, links: data.map((r, i) => ({ source: name(r[0]), target: name(r[1]), value: must(r, i, 2) })) };
    case 'candlestick':
      return {
        ...out,
        labels: data.map((r) => name(r[0])),
        candles: data.map((r, i) => {
          const volume = r.length > 5 ? num(r, i, 5) : null;
          return { open: must(r, i, 1), high: must(r, i, 2), low: must(r, i, 3), close: must(r, i, 4), ...(volume !== null ? { volume } : {}) };
        }),
      };
    case 'gantt':
      return { ...out, tasks: data.map((r) => ({ name: name(r[0], 80), start: (r[1] ?? '').trim(), end: (r[2] ?? '').trim(), ...(name(r[3]) ? { group: name(r[3]) } : {}) })) };
    default:
      if (header.length < 2) throw new Error('give a label column and one value column at least');
      return {
        ...out,
        labels: data.map((r) => name(r[0])),
        series: header.slice(1, 9).map((n, j) => ({ name: name(n) || `Series ${j + 1}`, values: data.map((r, i) => num(r, i, j + 1)) })),
      };
  }
}
