/**
 * A dashboard: tiles (a number, a table, a chart), each the result of a query over the user's data files, drawn as a
 * page in the chat (the theme's colours, so it follows light and dark). Its numbers are those of the moment it was made.
 */
import type { ChartSpec, DashboardTile } from '@appubot/protocol';
import { chartSvg, PAGE_PALETTE } from './chart';
import type { QueryResult } from './result';
import { cellText, dateText, esc, formatValue } from './format';

/** rows a tile reads: a chart's points, a table's rows */
export const TILE_ROWS = { table: 200, chart: 500, number: 1 } as const;

export class TileError extends Error {}

const SIZE = { full: { w: 640, h: 260 }, half: { w: 320, h: 220 }, third: { w: 210, h: 170 } } as const;

const label = (v: unknown): string => (v instanceof Date ? dateText(v) : cellText(v));

/** A chart from a tile's result: the first column along the axis, every number column after it a series; or, for
 * three columns (category, group, number), one series per group. */
export function tileChart(t: DashboardTile, r: QueryResult): ChartSpec {
  const type = t.show as ChartSpec['type'];
  const [first, ...rest] = r.columns;
  if (!first) throw new TileError('it returned no columns');
  const base = { type, ...(t.stacked ? { stacked: true } : {}), ...(t.horizontal ? { horizontal: true } : {}), ...(t.format ? { format: t.format } : {}) };
  if (type !== 'scatter' && rest.length === 2 && !rest[0]!.numeric && rest[1]!.numeric) {
    const labels: string[] = [];
    const groups = new Map<string, Map<string, number>>();
    for (const row of r.rows) {
      const x = label(row[0]);
      if (!labels.includes(x)) labels.push(x);
      const g = label(row[1]);
      if (!groups.has(g)) groups.set(g, new Map());
      groups.get(g)!.set(x, Number(row[2]));
    }
    const series = [...groups].slice(0, 12).map(([name, m]) => ({ name, values: labels.map((x) => (m.has(x) ? m.get(x)! : null)) }));
    return { ...base, labels, series };
  }
  const numbers = rest.map((c, i) => ({ c, i: i + 1 })).filter((x) => x.c.numeric);
  if (!numbers.length) throw new TileError('a chart needs a number column after its first column');
  const use = type === 'pie' || type === 'donut' ? numbers.slice(0, 1) : numbers.slice(0, 12);
  return {
    ...base,
    labels: r.rows.map((row) => (type === 'scatter' ? Number(row[0]) : label(row[0]))),
    series: use.map(({ c, i }) => ({ name: c.name, values: r.rows.map((row) => (row[i] === null || row[i] === undefined ? null : Number(row[i]))) })),
  };
}

function numberTile(t: DashboardTile, r: QueryResult): string {
  const row = r.rows[0] ?? [];
  const i = Math.max(0, r.columns.findIndex((c) => c.numeric));
  const v = row[i];
  const text = typeof v === 'number' ? formatValue(v, t.format, Math.abs(v) >= 1e6) : label(v);
  return `<div class="num">${esc(text || '–')}</div>`;
}

function tableTile(t: DashboardTile, r: QueryResult): string {
  const head = r.columns.map((c) => `<th${c.numeric ? ' class="r"' : ''}>${esc(c.name)}</th>`).join('');
  const body = r.rows.map((row) => `<tr>${row.map((v, i) => {
    const c = r.columns[i];
    const num = c?.numeric && typeof v === 'number';
    // the tile's format is for amounts: a whole-number column (a count) reads as a number
    const fmt = c && /INT/.test(c.type) ? undefined : t.format;
    return `<td${num ? ' class="r"' : ''}>${esc(num ? formatValue(v as number, fmt) : label(v))}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="tbl"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

const CSS = [
  '.grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}',
  '.tile{grid-column:span 6;min-width:0;background:var(--surface);border-radius:var(--radius);padding:12px 14px 14px}',
  '.tile.half{grid-column:span 3}.tile.third{grid-column:span 2}',
  '@media (max-width:520px){.tile.half,.tile.third{grid-column:span 6}}',
  '.tile h3{margin:0 0 8px;font-size:12px;font-weight:500;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.num{font-size:26px;font-weight:600;letter-spacing:-.02em;line-height:1.15;font-variant-numeric:tabular-nums}',
  '.tbl{max-height:320px;overflow:auto;margin:0 -4px}.tbl table{font-size:12.5px}.tbl th{position:sticky;top:0;background:var(--surface)}',
  '.r{text-align:right}',
].join('');

export const tileWidth = (t: DashboardTile): keyof typeof SIZE => t.width ?? (t.show === 'number' ? 'third' : 'full');

/** The dashboard's page, from each tile and its query's result. */
export function dashboardHtml(title: string, tiles: { tile: DashboardTile; result: QueryResult }[]): string {
  const body = tiles.map(({ tile, result }) => {
    const w = tileWidth(tile);
    let inner: string;
    if (tile.show === 'number') inner = numberTile(tile, result);
    else if (tile.show === 'table') inner = tableTile(tile, result);
    else {
      let spec: ChartSpec;
      try { spec = tileChart(tile, result); } catch (e) { throw new TileError(`Tile "${tile.title}": ${(e as Error).message}`); }
      inner = chartSvg(spec, { width: SIZE[w].w, height: SIZE[w].h, palette: PAGE_PALETTE });
    }
    return `<section class="tile ${w}"><h3>${esc(tile.title)}</h3>${inner}</section>`;
  }).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body><h1>${esc(title)}</h1><div class="grid">${body}</div></body></html>`;
}
