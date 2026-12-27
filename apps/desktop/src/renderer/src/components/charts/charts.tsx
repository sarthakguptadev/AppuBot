// The charts (the Dashboard's cards, the Usage page), drawn as SVG at the card's own size: lines and areas on smooth
// curves, bars (grouped, stacked, or sideways), a donut with its list, a radar, a funnel and a scatter (flows, candles
// and plans are in chartsMore.tsx). Series take the eight chart colours (charts.css). Two or more series get a legend
// that hides and shows them; the plot steps through its points under the pointer or the arrow keys, with a frosted
// tooltip, and a hidden table reads it to screen readers.
import { Component, cloneElement, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement, type ReactNode, type RefObject } from 'react';
import type { DashboardChartSchema } from '@appubot/protocol';
import type { z } from 'zod';
import { cn } from '../ui';
import { useT } from '../../lib/i18n';
import { numberFormat } from '../../lib/intlFormat';
import { Candles, Gantt, Sankey } from './chartsMore';
import { BOUNCY, SOFT, useHeld, useMorph, useSpring, type Spring } from './motion';
import './charts.css';

type ChartData = z.infer<typeof DashboardChartSchema>;

/** an element's size, kept as it changes */
export function useSize<T extends HTMLElement>(): [RefObject<T | null>, { width: number; height: number }] {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const r = e!.contentRect;
      setSize((s) => (s.width === Math.round(r.width) && s.height === Math.round(r.height) ? s : { width: Math.round(r.width), height: Math.round(r.height) }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

/** the colour of the i-th series; past the eighth, the dim text colour */
export const seriesColor = (i: number): string => (i < 8 ? `var(--chart-${i + 1})` : 'var(--dash-dim)');

export type Fmt = (v: number, compact?: boolean) => string;

const plain = (v: number, compact: boolean): string => {
  const short = compact && Math.abs(v) >= 10_000;
  return numberFormat(undefined, { notation: short ? 'compact' : 'standard', maximumFractionDigits: short ? 1 : Number.isInteger(v) ? 0 : 2 }).format(v);
};

/**
 * Numbers in a chart's unit: a three-letter currency code as that currency (whole amounts without decimals), a
 * percent word or sign after the number, a single currency sign in front, any other word after a space. `compact`
 * (axis labels) writes thousands as K and millions as M from 10,000 up.
 */
export function unitFormat(unit?: string): Fmt {
  const u = unit?.trim() ?? '';
  if (/^[A-Z]{3}$/.test(u)) {
    try {
      numberFormat(undefined, { style: 'currency', currency: u }).format(1);
      return (v, compact = false) => {
        const short = compact && Math.abs(v) >= 10_000;
        const digits = short ? { maximumFractionDigits: 1 } : Number.isInteger(v) ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 };
        return numberFormat(undefined, { style: 'currency', currency: u, notation: short ? 'compact' : 'standard', ...digits }).format(v);
      };
    } catch { /* a code this runtime doesn't know as a currency: a word after the number */ }
  }
  if (/^(%|percent|per ?cent|pct)$/i.test(u)) return (v, compact = false) => `${plain(v, compact)}%`;
  if (/^[$€£¥₹]$/.test(u)) return (v, compact = false) => (v < 0 ? `-${u}${plain(-v, compact)}` : `${u}${plain(v, compact)}`);
  if (u) return (v, compact = false) => `${plain(v, compact)} ${u}`;
  return (v, compact = false) => plain(v, compact);
}

const DATE = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const DAY = 86_400_000;

/**
 * Labels that are all dates, written for the span they cover: within 2 days the time (or day and month at midnight), up to
 * 120 days day and month, up to 2 years the month (with the year at January), beyond that the year. `long` is the
 * full date for the tooltip. Null when any label isn't a date.
 */
export function dateLabels(labels: readonly string[]): { short: string[]; long: string[] } | null {
  if (!labels.length || !labels.every((l) => DATE.test(l))) return null;
  const times = labels.map((l) => (l.length === 10 ? Date.parse(`${l}T00:00:00`) : Date.parse(l)));
  if (times.some((t) => Number.isNaN(t))) return null;
  const span = Math.max(...times) - Math.min(...times);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o);
  const dayMonth = f({ day: 'numeric', month: 'short' });
  const short = times.map((t) => {
    const d = new Date(t);
    if (span <= 2 * DAY) return d.getHours() === 0 && d.getMinutes() === 0 ? dayMonth.format(d) : f({ hour: 'numeric', minute: '2-digit' }).format(d);
    if (span <= 120 * DAY) return dayMonth.format(d);
    if (span <= 730 * DAY) return d.getMonth() === 0 ? f({ month: 'short', year: 'numeric' }).format(d) : f({ month: 'short' }).format(d);
    return f({ year: 'numeric' }).format(d);
  });
  const full = f(span <= 2 * DAY ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
  return { short, long: times.map((t) => full.format(new Date(t))) };
}

/** round steps from `lo` to `hi`, about `count` of them, both ends rounded out to a step */
export function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (!(hi > lo)) hi = lo + 1;
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999) ?? raw;
  const out: number[] = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; out.length < 50; v += step) {
    out.push(Number(v.toFixed(10)));
    if (v >= hi - step * 1e-9) break;
  }
  return out;
}

/** a smooth curve through the points that never overshoots between them (monotone in x) */
export function monotonePath(pts: readonly (readonly [number, number])[]): string {
  const n = pts.length;
  if (!n) return '';
  const p = (i: number) => `${pts[i]![0].toFixed(2)},${pts[i]![1].toFixed(2)}`;
  if (n < 3) return `M${p(0)}${n === 2 ? `L${p(1)}` : ''}`;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1]![0] - pts[i]![0] || 1e-6);
    m.push((pts[i + 1]![1] - pts[i]![1]) / dx[i]!);
  }
  const t = [m[0]!];
  for (let i = 1; i < n - 1; i++) {
    t.push(m[i - 1]! * m[i]! <= 0 ? 0 : (3 * (dx[i - 1]! + dx[i]!)) / ((2 * dx[i]! + dx[i - 1]!) / m[i - 1]! + (dx[i]! + 2 * dx[i - 1]!) / m[i]!));
  }
  t.push(m[n - 2]!);
  let d = `M${p(0)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i]!;
    const [x1, y1] = pts[i + 1]!;
    const h = dx[i]! / 3;
    d += `C${(x0 + h).toFixed(2)},${(y0 + t[i]! * h).toFixed(2)} ${(x1 - h).toFixed(2)},${(y1 - t[i + 1]! * h).toFixed(2)} ${p(i + 1)}`;
  }
  return d;
}

const num = (v: number | null | undefined): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
/** React's id without its colons, for an svg url(#…) */
const svgId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, '');
/** about how wide a 12px label is */
const textW = (s: string) => s.length * 6.6 + 2;
const clip = (s: string, w: number) => (textW(s) <= w ? s : `${s.slice(0, Math.max(1, Math.floor((w - 8) / 6.6)))}…`);

export interface TipRow { color?: string; name: string; value: string }

/** The frosted tooltip: a title strip, then a row per value (marker, name, value at the end), 16px beside the point. */
export function Tip({ x, y, width, height, title, rows, leaving = false }: { x: number; y: number; width: number; height: number; title?: string; rows: TipRow[]; leaving?: boolean }) {
  const flip = x > width * 0.6;
  const [gx, gy] = useSpring([x, Math.max(8, Math.min(height - 8, y))], !leaving);
  return (
    <div
      role="presentation"
      className={cn('dash-tip pointer-events-none absolute z-10', leaving && 'dash-tip-out')}
      style={{ left: gx, top: gy, transform: `translate(${flip ? 'calc(-100% - 16px)' : '16px'}, -50%)` }}
    >
      {title ? <div dir="auto" className="dash-tip-title truncate">{title}</div> : null}
      <div className="flex flex-col gap-1 px-3 py-2">
        {rows.map((r, i) => (
          <div key={i} className="flex min-w-0 items-center gap-2">
            {r.color ? <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: r.color }} /> : null}
            <span dir="auto" className="min-w-0 truncate text-muted">{r.name}</span>
            <span className="ms-auto ps-4 font-medium tabular-nums text-fg">{r.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** a tooltip that, when it goes, fades out where it was with what it said, and glides from point to point while it stays */
export function HeldTip({ tip }: { tip: ReactElement<{ leaving?: boolean }> | null }) {
  const [shown, leaving] = useHeld(tip);
  return shown ? cloneElement(shown, { leaving }) : null;
}

/** a point that glides to (x, y) on a spring while `on` (a crosshair, a band, a lit dot) */
export function Glide({ to, on, spring, children }: { to: readonly number[]; on: boolean; spring?: Spring; children: (at: number[]) => ReactNode }) {
  return <>{children(useSpring(to, on, spring))}</>;
}

const MORPHS = new Set(['line', 'area', 'bar', 'radar', 'candlestick']);
/** what must stay the same for a chart's new numbers to move from its old ones: its kind, labels and series */
const chartShape = (d: ChartData) => (MORPHS.has(d.type) ? JSON.stringify([d.type, d.stacked, d.horizontal, d.labels, d.series.map((s) => [s.name, s.values.length]), d.candles?.length]) : `${Math.random()}`);
const lerp = (a: number | null | undefined, b: number | null | undefined, p: number) => (typeof a === 'number' && typeof b === 'number' ? a + (b - a) * p : b);
function mixChart(from: ChartData, to: ChartData, p: number): ChartData {
  return {
    ...to,
    series: to.series.map((s, k) => ({ ...s, values: s.values.map((v, i) => lerp(from.series[k]?.values[i], v, p) as typeof v) })),
    ...(to.candles ? { candles: to.candles.map((c, i) => { const f = from.candles?.[i]; return f ? { ...c, open: lerp(f.open, c.open, p)!, high: lerp(f.high, c.high, p)!, low: lerp(f.low, c.low, p)!, close: lerp(f.close, c.close, p)! } : c; }) } : {}),
  };
}

export interface BodyProps { data: ChartData; width: number; height: number; hidden: ReadonlySet<number>; hot: number | null; title: string }

/** A chart card's chart, filling its box; `tall` (more than one row) has room for a legend over the plot. */
export function Chart({ data: given, title = '', tall = true }: { data: ChartData; title?: string; tall?: boolean }) {
  const shape = useMemo(() => chartShape(given), [given]);
  const data = useMorph(given, shape, mixChart);
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const [hidden, setHidden] = useState<ReadonlySet<number>>(() => new Set());
  const [hot, setHot] = useState<number | null>(null);
  const count = data.series.length;
  const legend = tall && count >= 2 && data.type !== 'pie' && data.type !== 'funnel';
  if (data.type === 'gantt') return <><Gantt data={data} title={title} /><DataTable data={data} title={title} /></>;
  const toggle = (i: number) => setHidden((h) => {
    const next = new Set(h);
    if (next.has(i)) next.delete(i);
    else if (count - next.size > 1) next.add(i);
    return next;
  });
  const Body = data.type === 'sankey' ? Sankey : data.type === 'candlestick' ? Candles : data.type === 'pie' ? Donut : data.type === 'radar' ? Radar : data.type === 'funnel' ? Funnel : data.type === 'scatter' ? Scatter : data.type === 'bar' && data.horizontal ? BarsAcross : Plot;
  return (
    <div className="flex h-full min-h-0 flex-col gap-1">
      {legend ? <Legend names={data.series.map((s) => s.name)} hidden={hidden} onToggle={toggle} hot={hot} onHot={setHot} /> : null}
      <div ref={ref} className="relative min-h-12 flex-1">
        {width > 0 && height > 0 ? <Body data={data} width={width} height={height} hidden={hidden} hot={hot} title={title} /> : null}
      </div>
      <DataTable data={data} title={title} />
    </div>
  );
}

function Legend({ names, hidden, onToggle, hot, onHot }: { names: string[]; hidden: ReadonlySet<number>; onToggle: (i: number) => void; hot: number | null; onHot: (i: number | null) => void }) {
  return (
    <div className="-ms-2 flex shrink-0 flex-wrap gap-x-2 gap-y-1">
      {names.map((name, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={!hidden.has(i)}
          onClick={() => onToggle(i)}
          onPointerEnter={() => onHot(i)}
          onPointerLeave={() => onHot(null)}
          onFocus={() => onHot(i)}
          onBlur={() => onHot(null)}
          className={cn('dash-legend-item flex min-w-0 items-center gap-2 rounded-[8px] px-2 py-1.5 text-note font-medium outline-none transition-opacity duration-150', hidden.has(i) ? 'text-[var(--dash-dim)]' : 'text-fg', hot !== null && hot !== i && 'opacity-40')}
        >
          <span aria-hidden className="size-2.5 shrink-0 rounded-full border-[1.5px]" style={{ borderColor: seriesColor(i) }} />
          <span dir="auto" className="truncate">{name}</span>
        </button>
      ))}
    </div>
  );
}

/** the chart's numbers as a table for screen readers, captioned with the card's title */
function DataTable({ data, title }: { data: ChartData; title: string }) {
  const fmt = unitFormat(data.unit);
  const cell = (v: number | null | undefined) => { const n = num(v); return n === null ? '' : fmt(n); };
  return (
    <table className="sr-only">
      <caption>{title}</caption>
      {data.type === 'sankey' ? (
        <tbody>{(data.links ?? []).map((l, i) => <tr key={i}><th scope="row">{`${l.source} → ${l.target}`}</th><td>{fmt(l.value)}</td></tr>)}</tbody>
      ) : data.type === 'candlestick' ? (
        <tbody>{(data.candles ?? []).map((c, i) => <tr key={i}><th scope="row">{data.labels[i]}</th><td>{fmt(c.open)}</td><td>{fmt(c.high)}</td><td>{fmt(c.low)}</td><td>{fmt(c.close)}</td></tr>)}</tbody>
      ) : data.type === 'gantt' ? (
        <tbody>{(data.tasks ?? []).map((k, i) => <tr key={i}><th scope="row">{k.name}</th><td>{k.start}</td><td>{k.end}</td>{k.group ? <td>{k.group}</td> : null}</tr>)}</tbody>
      ) : data.type === 'scatter' ? (
        <>
          <thead><tr><td /><th scope="col">{data.axes?.x ?? 'x'}</th><th scope="col">{data.axes?.y ?? 'y'}</th></tr></thead>
          <tbody>{data.series.flatMap((s, k) => (s.points ?? []).map(([x, y], i) => <tr key={`${k}-${i}`}><th scope="row">{s.name}</th><td>{fmt(x)}</td><td>{fmt(y)}</td></tr>))}</tbody>
        </>
      ) : (
        <>
          <thead><tr><td />{data.series.map((s, k) => <th key={k} scope="col">{s.name}</th>)}</tr></thead>
          <tbody>{data.labels.map((l, i) => <tr key={i}><th scope="row">{l}</th>{data.series.map((s, k) => <td key={k}>{cell(s.values[i])}</td>)}</tr>)}</tbody>
        </>
      )}
    </table>
  );
}

/** the point under the pointer or the keys, and where its tooltip goes; the arrows, Home, End and Escape step it */
function useStepper(n: number) {
  const [at, setAt] = useState<{ i: number; x: number; y: number; keyed: boolean } | null>(null);
  const onKey = (e: KeyboardEvent, place: (i: number) => { x: number; y: number }) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    let i: number | null = null;
    if (step) i = at === null ? (step > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, at.i + step));
    else if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = n - 1;
    else if (e.key === 'Escape') { setAt(null); return; }
    if (i === null || !n) return;
    e.preventDefault();
    setAt({ i, ...place(i), keyed: true });
  };
  return { at, setAt, onKey };
}

/** the item an arrow, Home or End steps to from `at` among `n`; null for Escape, undefined for any other key */
export function keyStep(key: string, at: number | null, n: number): number | null | undefined {
  if (key === 'Escape') return null;
  if (!n) return undefined;
  const d = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 0;
  if (d) return at === null ? (d > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, at + d));
  return key === 'Home' ? 0 : key === 'End' ? n - 1 : undefined;
}

const PLOT = 'dash-plot absolute inset-0 outline-none';
const AXIS = 'fill-[var(--ab-muted)] text-note tabular-nums';

/** where an axis label sits: centred on its point, the first starting at it and one that would run off the end ending at it */
export function labelAt(x: number, w: number, i: number, end: number, middle: boolean): { from: number; anchor: 'start' | 'middle' | 'end' } {
  if (middle) return { from: x - w / 2, anchor: 'middle' };
  if (i === 0) return { from: x, anchor: 'start' };
  return x + w / 2 > end ? { from: x - w, anchor: 'end' } : { from: x - w / 2, anchor: 'middle' };
}

/**
 * Which labels along an axis get drawn: every k-th from the first, at an even step, the smallest k that keeps each
 * clear of the next (8px) where it actually sits, its ends anchored in.
 */
export function spaced(xs: readonly number[], widths: readonly number[], room: number, end: number, middle: boolean): Set<number> {
  const n = xs.length;
  const widest = Math.max(0, ...widths);
  for (let k = Math.max(1, Math.ceil((n * (widest + 12)) / Math.max(1, room))); ; k++) {
    let last = -Infinity;
    let clear = true;
    for (let i = 0; i < n && clear; i += k) {
      const { from } = labelAt(xs[i]!, widths[i]!, i, end, middle);
      clear = from >= last + 8;
      last = from + widths[i]!;
    }
    if (clear || k >= n) {
      const out = new Set<number>();
      for (let i = 0; i < n; i += k) out.add(i);
      return out;
    }
  }
}

const valueRows = (shown: { s: ChartData['series'][number]; k: number }[], i: number, fmt: Fmt): TipRow[] =>
  shown.map(({ s, k }) => { const v = num(s.values[i]); return { color: seriesColor(k), name: s.name, value: v === null ? '–' : fmt(v) }; });

/** Lines, areas and upright bars: the values up the start, the labels under the plot. */
function Plot({ data, width, height, hidden, hot, title }: BodyProps) {
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const dates = useMemo(() => dateLabels(data.labels), [data.labels]);
  const ids = svgId(useId());
  const n = Math.max(data.labels.length, ...data.series.map((s) => s.values.length));
  const { at, setAt, onKey } = useStepper(n);
  if (!n) return null;
  const bar = data.type === 'bar';
  const area = data.type === 'area';
  const stacked = !!data.stacked && data.type !== 'line';
  const shown = data.series.map((s, k) => ({ s, k })).filter(({ k }) => !hidden.has(k));
  const short = dates?.short ?? data.labels;
  const long = dates?.long ?? data.labels;
  const tops = new Map<number, (number | null)[]>();
  const floors = new Map<number, number[]>();
  let below: number[] = Array.from({ length: n }, () => 0);
  for (const { s, k } of shown) {
    const vals = Array.from({ length: n }, (_, i) => num(s.values[i]));
    if (stacked) {
      floors.set(k, below);
      const next = vals.map((v, i) => below[i]! + Math.max(0, v ?? 0));
      tops.set(k, next);
      below = next;
    } else tops.set(k, vals);
  }
  const all = [...tops.values()].flat().filter((v): v is number => v !== null);
  const lo0 = all.length ? Math.min(...all) : 0;
  const hi0 = all.length ? Math.max(...all) : 1;
  const fromZero = bar || area || stacked || lo0 >= 0;
  const ticks = niceTicks(fromZero ? Math.min(0, lo0) : lo0, hi0, Math.max(2, Math.min(4, Math.floor((height - 34) / 64))));
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const left = Math.max(...ticks.map((t) => textW(fmt(t, true)))) + 12;
  const top = 8;
  const bottom = 26;
  const w = Math.max(1, width - left);
  const h = Math.max(1, height - top - bottom);
  const y = (v: number) => top + h - ((v - lo) / (hi - lo || 1)) * h;
  const band = w / n;
  const xAt = (i: number) => left + (bar ? band * (i + 0.5) : n === 1 ? w / 2 : (i / (n - 1)) * w);
  const nearest = (px: number) => Math.max(0, Math.min(n - 1, bar ? Math.floor((px - left) / band) : Math.round(((px - left) / w) * (n - 1))));
  const place = (i: number) => ({ x: xAt(i), y: y(Math.max(lo, ...shown.map(({ k }) => tops.get(k)![i] ?? lo))) });
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (px < left - 4) { setAt(null); return; }
    setAt({ i: nearest(px), x: px, y: e.clientY - r.top, keyed: false });
  };
  const idx = at?.i ?? null;
  const dim = (k: number) => (hot !== null && hot !== k ? 0.3 : 1);
  const marks: ReactNode[] = [];
  const lines: ReactNode[] = [];
  if (bar) {
    const inner = band * (2 / 3);
    const count = stacked ? 1 : Math.max(1, shown.length);
    const thick = stacked ? Math.min(40, inner) : Math.max(1, Math.min(28, (inner - 4 * (count - 1)) / count));
    const groupW = stacked ? thick : count * thick + 4 * (count - 1);
    for (let i = 0; i < n; i++) {
      const x0 = xAt(i) - groupW / 2;
      const last = stacked ? [...shown].reverse().find(({ s }) => (num(s.values[i]) ?? 0) > 0)?.k : undefined;
      shown.forEach(({ k }, j) => {
        const v = tops.get(k)![i];
        if (v === null || v === undefined) return;
        const from = stacked ? floors.get(k)![i]! : 0;
        if (v === from) return;
        const x = stacked ? x0 : x0 + j * (thick + 4);
        const ya = y(Math.max(from, v));
        const yb = y(Math.min(from, v));
        const gap = stacked && from > 0 ? 2 : 0;
        const far = !stacked || k === last;
        marks.push(<path key={`${i}-${k}`} d={barPath(x, ya, thick, Math.max(0, yb - ya - gap), far ? Math.min(8, thick / 2) : 0, v >= 0 ? 'top' : 'bottom')} fill={seriesColor(k)} opacity={dim(k)} className="dash-grow" style={{ animationDelay: `${Math.min(i * 35, 400)}ms` }} />);
      });
    }
  } else {
    for (const { k } of shown) {
      const vals = tops.get(k)!;
      const runs: [number, number][][] = [];
      let run: [number, number][] = [];
      vals.forEach((v, i) => {
        if (v === null) { if (run.length) runs.push(run); run = []; } else run.push([xAt(i), y(v)]);
      });
      if (run.length) runs.push(run);
      runs.forEach((pts, r) => {
        if (area) {
          const x0 = pts[0]![0];
          const x1 = pts[pts.length - 1]![0];
          const floor: [number, number][] = stacked
            ? floors.get(k)!.map((v, i) => [xAt(i), y(v)] as [number, number]).filter((p) => p[0] >= x0 && p[0] <= x1)
            : [[x1, y(Math.max(lo, 0))], [x0, y(Math.max(lo, 0))]];
          const back = stacked ? monotonePath([...floor].reverse()).replace(/^M/, 'L') : `L${floor.map((p) => p.join(',')).join('L')}`;
          marks.push(<path key={`a${k}-${r}`} d={`${monotonePath(pts)}${back}Z`} fill={`url(#${ids}g${k})`} className="dash-area" style={hot !== null && hot !== k ? { opacity: 0.08 } : undefined} />);
        }
        const line = (key: string) => <path key={key} d={monotonePath(pts)} fill="none" stroke={seriesColor(k)} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" opacity={dim(k)} className="dash-line" />;
        marks.push(line(`l${k}-${r}`));
        lines.push(line(`h${k}-${r}`));
      });
    }
  }
  const labelled = spaced(Array.from({ length: n }, (_, i) => xAt(i)), Array.from({ length: n }, (_, i) => textW(short[i] ?? '')), w, width, bar || n === 1);
  const pill = idx !== null && !bar ? { x: Math.max(left, Math.min(width, xAt(idx))), w: textW(short[idx] ?? '') + 16 } : null;
  const zero = y(Math.max(lo, Math.min(hi, 0)));
  return (
    <div className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={(e) => onKey(e, place)} onBlur={() => { if (at?.keyed) setAt(null); }}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        <defs>
          <linearGradient id={`${ids}fade`} gradientUnits="userSpaceOnUse" x1={left} x2={left + w} y1={0} y2={0}>
            <stop offset="0" stopColor="#fff" stopOpacity={0} /><stop offset="0.12" stopColor="#fff" /><stop offset="0.88" stopColor="#fff" /><stop offset="1" stopColor="#fff" stopOpacity={0} />
          </linearGradient>
          <mask id={`${ids}m`} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}><rect x={left} y={0} width={w} height={height} fill={`url(#${ids}fade)`} /></mask>
          {area ? shown.map(({ k }) => (
            <linearGradient key={k} id={`${ids}g${k}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor={seriesColor(k)} /><stop offset="1" stopColor={seriesColor(k)} stopOpacity={0} /></linearGradient>
          )) : null}
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width} y1={y(t)} y2={y(t)} className="dash-gridline" />
            <text x={left - 12} y={y(t)} dy="0.32em" textAnchor="end" className={AXIS}>{fmt(t, true)}</text>
          </g>
        ))}
        {bar && idx !== null ? <Glide to={[left + band * idx + 2]} on>{([bx]) => <rect x={bx} y={top} width={Math.max(0, band - 4)} height={h} rx={6} className="dash-band" />}</Glide> : null}
        {bar ? <line x1={left} x2={width} y1={zero} y2={zero} className="dash-baseline" /> : null}
        {bar ? marks : (
          <g mask={`url(#${ids}m)`}>
            <g className={cn('dash-reveal', idx !== null && 'dash-hovering')}>{marks}</g>
            {idx !== null ? (
              <Glide to={[xAt(Math.max(0, idx - 1)), xAt(Math.min(n - 1, idx + 1))]} on spring={SOFT}>
                {([a, b]) => (
                  <>
                    <clipPath id={`${ids}lit`}><rect x={a} y={-height} width={Math.max(0, b! - a!)} height={height * 3} /></clipPath>
                    <g clipPath={`url(#${ids}lit)`}>{lines}</g>
                  </>
                )}
              </Glide>
            ) : null}
          </g>
        )}
        {!bar && idx !== null ? (
          <Glide to={[xAt(idx), ...shown.map(({ k }) => y(tops.get(k)![idx] ?? lo))]} on>
            {([cx, ...cy]) => (
              <g>
                <line x1={cx} x2={cx} y1={top} y2={top + h} className="dash-cross" />
                {shown.map(({ k }, j) => {
                  const v = tops.get(k)![idx];
                  return v === null || v === undefined ? null : (
                    <g key={k}><circle cx={cx} cy={cy[j]} r={10} fill={seriesColor(k)} opacity={0.3} /><circle cx={cx} cy={cy[j]} r={4} fill={seriesColor(k)} /></g>
                  );
                })}
              </g>
            )}
          </Glide>
        ) : null}
        {(() => {
          let end = -Infinity;
          return short.map((l, i) => {
            if (!labelled.has(i) || (pill && Math.abs(xAt(i) - pill.x) < (pill.w + textW(l)) / 2 + 4)) return null;
            const { from, anchor } = labelAt(xAt(i), textW(l), i, width, bar || n === 1);
            if (from < end + 8) return null;
            end = from + textW(l);
            return <text key={i} x={xAt(i)} y={height - 6} textAnchor={anchor} className={AXIS}>{l}</text>;
          });
        })()}
        {pill ? (
          <g>
            <rect x={pill.x - pill.w / 2} y={height - 22} width={pill.w} height={20} rx={10} className="fill-[var(--ab-fg)]" />
            <text x={pill.x} y={height - 8} textAnchor="middle" className="fill-[var(--ab-bg)] text-ui font-medium tabular-nums">{short[idx!]}</text>
          </g>
        ) : null}
      </svg>
      <HeldTip tip={at ? <Tip x={place(at.i).x} y={place(at.i).y} width={width} height={height} title={long[at.i]} rows={valueRows(shown, at.i, fmt)} /> : null} />
    </div>
  );
}

/** a bar rounded only at its far end */
function barPath(x: number, y: number, w: number, h: number, r: number, end: 'top' | 'bottom' | 'right'): string {
  if (end === 'right') {
    const rr = Math.max(0, Math.min(r, h / 2, w));
    return `M${x},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h - rr}Q${x + w},${y + h} ${x + w - rr},${y + h}H${x}Z`;
  }
  const rr = Math.max(0, Math.min(r, w / 2, h));
  if (end === 'top') return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
  return `M${x},${y}V${y + h - rr}Q${x},${y + h} ${x + rr},${y + h}H${x + w - rr}Q${x + w},${y + h} ${x + w},${y + h - rr}V${y}Z`;
}

/** Bars lying sideways: the categories down the start (160px at most), the values along the bottom. */
function BarsAcross({ data, width, height, hidden, hot, title }: BodyProps) {
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const n = Math.max(data.labels.length, ...data.series.map((s) => s.values.length));
  const { at, setAt, onKey } = useStepper(n);
  if (!n) return null;
  const stacked = !!data.stacked;
  const shown = data.series.map((s, k) => ({ s, k })).filter(({ k }) => !hidden.has(k));
  const sums = Array.from({ length: n }, (_, i) => shown.reduce((a, { s }) => a + Math.max(0, num(s.values[i]) ?? 0), 0));
  const vals = shown.flatMap(({ s }) => s.values.map(num)).filter((v): v is number => v !== null);
  const ticks = niceTicks(Math.min(0, ...vals), Math.max(0, ...(stacked ? sums : vals)), width < 320 ? 3 : 5);
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const labelW = Math.min(160, Math.max(0, ...data.labels.map((l) => textW(l))) + 12);
  const right = textW(fmt(hi, true)) / 2 + 2;
  const bottom = 26;
  const w = Math.max(1, width - labelW - right);
  const h = Math.max(1, height - bottom - 4);
  const x = (v: number) => labelW + ((v - lo) / (hi - lo || 1)) * w;
  const band = h / n;
  const inner = band * (2 / 3);
  const count = stacked ? 1 : Math.max(1, shown.length);
  const thick = stacked ? Math.min(40, inner) : Math.max(1, Math.min(28, (inner - 4 * (count - 1)) / count));
  const groupH = stacked ? thick : count * thick + 4 * (count - 1);
  const place = (i: number) => ({ x: x(stacked ? sums[i]! : Math.max(0, ...shown.map(({ s }) => num(s.values[i]) ?? 0))), y: band * (i + 0.5) });
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const py = e.clientY - r.top;
    if (py > h) { setAt(null); return; }
    setAt({ i: Math.max(0, Math.min(n - 1, Math.floor(py / band))), x: e.clientX - r.left, y: py, keyed: false });
  };
  return (
    <div className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={(e) => onKey(e, place)} onBlur={() => { if (at?.keyed) setAt(null); }}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={0} y2={h} className="dash-gridline" />
            <text x={x(t)} y={height - 6} textAnchor="middle" className={AXIS}>{fmt(t, true)}</text>
          </g>
        ))}
        {at ? <Glide to={[band * at.i + 2]} on>{([by]) => <rect x={labelW - 6} y={by} width={w + 6} height={Math.max(0, band - 4)} rx={6} className="dash-band" />}</Glide> : null}
        <line x1={x(Math.max(lo, 0))} x2={x(Math.max(lo, 0))} y1={0} y2={h} className="dash-baseline" />
        {data.labels.map((l, i) => <text key={i} x={labelW - 12} y={band * (i + 0.5)} dy="0.32em" textAnchor="end" className={AXIS}>{clip(l, labelW - 12)}</text>)}
        {Array.from({ length: n }, (_, i) => {
          let base = 0;
          const y0 = band * (i + 0.5) - groupH / 2;
          const last = stacked ? [...shown].reverse().find(({ s }) => (num(s.values[i]) ?? 0) > 0)?.k : undefined;
          return shown.map(({ s, k }, j) => {
            const v = num(s.values[i]);
            if (v === null || v === 0) return null;
            const from = stacked ? base : 0;
            const to = stacked ? base + Math.max(0, v) : v;
            if (stacked) base = to;
            const xa = x(Math.min(from, to));
            const xb = x(Math.max(from, to));
            const gap = stacked && from > 0 ? 2 : 0;
            const far = !stacked || k === last;
            return <path key={`${i}-${k}`} d={barPath(xa + gap, stacked ? y0 : y0 + j * (thick + 4), Math.max(0, xb - xa - gap), thick, far ? Math.min(8, thick / 2) : 0, 'right')} fill={seriesColor(k)} opacity={hot !== null && hot !== k ? 0.3 : 1} className="dash-grow-x" style={{ animationDelay: `${Math.min(i * 35, 400)}ms` }} />;
          });
        })}
      </svg>
      <HeldTip tip={at ? <Tip x={place(at.i).x} y={place(at.i).y} width={width} height={height} title={data.labels[at.i]} rows={valueRows(shown, at.i, fmt)} /> : null} />
    </div>
  );
}

/** a radar's outer ring: the top value rounded up to 5 neat steps (1, 2, 2.5, 5 or 10 times a power of ten) */
export function radarTop(max: number): number {
  if (!(max > 0)) return 5;
  const raw = max / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999) ?? raw) * 5;
}

/** Each series as a filled shape over the labels' spokes, on 5 rings. */
export function Radar({ data, width, height, hidden, hot, title }: BodyProps) {
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const n = data.labels.length;
  const { at, setAt, onKey } = useStepper(n);
  if (n < 3) return null;
  const shown = data.series.map((s, k) => ({ s, k })).filter(({ k }) => !hidden.has(k));
  const hi = radarTop(Math.max(0, ...shown.flatMap(({ s }) => s.values.map((v) => num(v) ?? 0))));
  const pad = Math.min(64, width * 0.2);
  const r = Math.max(8, Math.min(width / 2 - pad, height / 2 - 20));
  const cx = width / 2;
  const cy = height / 2;
  const angle = (i: number) => -Math.PI / 2 + (i / n) * 2 * Math.PI;
  const pt = (i: number, v: number): [number, number] => [cx + Math.cos(angle(i)) * r * (v / hi), cy + Math.sin(angle(i)) * r * (v / hi)];
  const ring = (v: number) => data.labels.map((_, i) => pt(i, v).map((p) => p.toFixed(1)).join(',')).join(' ');
  const place = (i: number) => { const [px, py] = pt(i, hi); return { x: px, y: py }; };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - b.left - cx;
    const py = e.clientY - b.top - cy;
    if (Math.hypot(px, py) > r + 24) { setAt(null); return; }
    const a = (Math.atan2(py, px) + Math.PI / 2 + 2 * Math.PI) % (2 * Math.PI);
    setAt({ i: Math.round((a / (2 * Math.PI)) * n) % n, x: px + cx, y: py + cy, keyed: false });
  };
  return (
    <div className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={(e) => onKey(e, place)} onBlur={() => { if (at?.keyed) setAt(null); }}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        {[1, 2, 3, 4, 5].map((k) => <polygon key={k} points={ring((hi / 5) * k)} fill="none" className="dash-gridline dash-solid dash-ring" style={{ transformOrigin: `${cx}px ${cy}px`, animationDelay: `${(k - 1) * 80}ms` }} />)}
        {data.labels.map((l, i) => {
          const [x, y] = pt(i, hi);
          const [lx, ly] = pt(i, hi * 1.1);
          const side = Math.abs(lx - cx) < 4 ? 'middle' : lx > cx ? 'start' : 'end';
          return (
            <g key={i}>
              <line x1={cx} y1={cy} x2={x} y2={y} className="dash-gridline dash-solid dash-ring" style={{ transformOrigin: `${cx}px ${cy}px`, animationDelay: `${i * 50}ms` }} />
              <text x={lx} y={ly} dy="0.32em" textAnchor={side} className={cn(AXIS, 'dash-fade', at?.i === i && 'fill-[var(--ab-fg)]')} style={{ animationDelay: `${1100 + Math.min(i, 12) * 30}ms` }}>{clip(l, pad)}</text>
            </g>
          );
        })}
      </svg>
      {shown.map(({ s, k }, j) => (
        <svg key={k} width={width} height={height} className="dash-sweep absolute inset-0 overflow-visible" style={{ animationDelay: `${200 + j * 150}ms` }} aria-hidden>
          <g opacity={hot !== null && hot !== k ? 0.3 : 1} className="transition-opacity duration-150">
            <polygon points={data.labels.map((_, i) => pt(i, Math.max(0, num(s.values[i]) ?? 0)).map((p) => p.toFixed(1)).join(',')).join(' ')} fill={seriesColor(k)} fillOpacity={0.16} stroke={seriesColor(k)} strokeWidth={2} strokeLinejoin="round" />
            {data.labels.map((_, i) => {
              const [x, y] = pt(i, Math.max(0, num(s.values[i]) ?? 0));
              return <circle key={i} cx={x} cy={y} r={at?.i === i ? 3 : 2} fill={seriesColor(k)} />;
            })}
          </g>
        </svg>
      ))}
      <HeldTip tip={at ? <Tip x={place(at.i).x} y={place(at.i).y} width={width} height={height} title={data.labels[at.i]} rows={valueRows(shown, at.i, fmt)} /> : null} />
    </div>
  );
}

/** The first series' stages left to right as one flowing funnel in translucent layers, 4px apart, each value over it. */
export function Funnel({ data, width, height, title }: BodyProps) {
  const t = useT();
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const values = data.labels.map((_, i) => Math.max(0, num(data.series[0]?.values[i]) ?? 0));
  const n = values.length;
  const { at, setAt, onKey } = useStepper(n);
  if (!n) return null;
  const most = Math.max(...values, 0) || 1;
  const gap = 4;
  const head = 28;
  const colW = Math.max(1, (width - gap * (n - 1)) / n);
  const mid = head + (height - head) / 2;
  const half = (v: number) => Math.max(1, (v / most) * ((height - head) / 2 - 2));
  const x0 = (i: number) => i * (colW + gap);
  const shape = (i: number, scale: number) => {
    const a = half(values[i]!) * scale;
    const b = half(values[i + 1] ?? values[i]!) * scale;
    const l = x0(i);
    const r = l + colW;
    const c = l + colW / 2;
    return `M${l},${mid - a}C${c},${mid - a} ${c},${mid - b} ${r},${mid - b}V${mid + b}C${c},${mid + b} ${c},${mid + a} ${l},${mid + a}Z`;
  };
  const place = (i: number) => ({ x: x0(i) + colW / 2, y: mid });
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - b.left;
    setAt({ i: Math.max(0, Math.min(n - 1, Math.floor(px / (colW + gap)))), x: px, y: e.clientY - b.top, keyed: false });
  };
  const share = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '–');
  return (
    <div className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={(e) => onKey(e, place)} onBlur={() => { if (at?.keyed) setAt(null); }}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        {values.map((v, i) => (
          <g key={i} opacity={at && at.i !== i ? 0.55 : 1} className="dash-reveal transition-opacity duration-150">
            <Glide to={[at?.i === i ? 1.12 : 1]} on={at !== null}>
              {([grow]) => (
                <>
                  <path d={shape(i, grow!)} fill={seriesColor(0)} opacity={0.3} />
                  <path d={shape(i, 0.8 * grow!)} fill={seriesColor(0)} opacity={0.5} />
                  <path d={shape(i, 0.6 * grow!)} fill={seriesColor(0)} />
                </>
              )}
            </Glide>
            <text x={x0(i) + 12} y={16} className="fill-[var(--ab-fg)] text-ui font-medium tabular-nums">{fmt(v, true)}</text>
          </g>
        ))}
      </svg>
      <HeldTip tip={at ? (
        <Tip x={place(at.i).x} y={place(at.i).y} width={width} height={height} title={data.labels[at.i]}
          rows={[
            { color: seriesColor(0), name: data.series[0]?.name ?? '', value: fmt(values[at.i]!) },
            ...(at.i > 0 ? [{ name: t('dashboard.chart.ofFirst'), value: share(values[at.i]!, values[0]!) }, { name: t('dashboard.chart.ofPrevious'), value: share(values[at.i]!, values[at.i - 1]!) }] : []),
          ]} />
      ) : null} />
    </div>
  );
}

/** Each series' [x, y] points as 5px dots over x and y steps, the axes named when the bot named them. */
export function Scatter({ data, width, height, hidden, hot, title }: BodyProps) {
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const pts = data.series.flatMap((s, k) => (hidden.has(k) ? [] : (s.points ?? []).map(([x, y], i) => ({ x, y, k, i }))));
  const { at, setAt, onKey } = useStepper(pts.length);
  if (!pts.length) return null;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const yt = niceTicks(Math.min(...ys), Math.max(...ys), height < 140 ? 2 : 4);
  const xt = niceTicks(Math.min(...xs), Math.max(...xs), width < 280 ? 2 : 4);
  const yTitle = data.axes?.y ? 18 : 0;
  const xTitle = data.axes?.x ? 18 : 0;
  const left = Math.max(...yt.map((v) => textW(fmt(v, true)))) + 12 + yTitle;
  const w = Math.max(1, width - left - 8);
  const h = Math.max(1, height - 26 - xTitle - 8);
  const [ylo, yhi] = [yt[0]!, yt[yt.length - 1]!];
  const [xlo, xhi] = [xt[0]!, xt[xt.length - 1]!];
  const x = (v: number) => left + ((v - xlo) / (xhi - xlo || 1)) * w;
  const y = (v: number) => 8 + h - ((v - ylo) / (yhi - ylo || 1)) * h;
  const place = (i: number) => ({ x: x(pts[i]!.x), y: y(pts[i]!.y) });
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - b.left;
    const py = e.clientY - b.top;
    let best = -1;
    let d = 24;
    pts.forEach((p, i) => { const dd = Math.hypot(x(p.x) - px, y(p.y) - py); if (dd < d) { d = dd; best = i; } });
    setAt(best < 0 ? null : { i: best, x: px, y: py, keyed: false });
  };
  const cur = at ? pts[at.i] : undefined;
  return (
    <div className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={(e) => onKey(e, place)} onBlur={() => { if (at?.keyed) setAt(null); }}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        {yt.map((v) => (
          <g key={`y${v}`}>
            <line x1={left} x2={width} y1={y(v)} y2={y(v)} className="dash-gridline" />
            <text x={left - 12} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS}>{fmt(v, true)}</text>
          </g>
        ))}
        {xt.map((v, i) => <text key={`x${v}`} x={x(v)} y={height - 6 - xTitle} textAnchor={i === 0 ? 'start' : i === xt.length - 1 ? 'end' : 'middle'} className={AXIS}>{fmt(v, true)}</text>)}
        {data.axes?.x ? <text x={left + w / 2} y={height - 4} textAnchor="middle" className="fill-[var(--ab-muted)] text-note font-medium">{data.axes.x}</text> : null}
        {data.axes?.y ? <text transform={`translate(12, ${8 + h / 2}) rotate(-90)`} textAnchor="middle" className="fill-[var(--ab-muted)] text-note font-medium">{data.axes.y}</text> : null}
        {pts.map((p, i) => (
          <circle key={`${p.k}-${p.i}`} cx={x(p.x)} cy={y(p.y)} r={at?.i === i ? 5 * 1.35 : 5} fill={seriesColor(p.k)} fillOpacity={0.85} opacity={hot !== null && hot !== p.k ? 0.3 : 1} className="dash-dot-in" style={{ animationDelay: `${Math.round((Math.max(0, x(p.x) - left) / Math.max(1, w)) * 600)}ms` }} />
        ))}
      </svg>
      <HeldTip tip={at && cur ? (
        <Tip x={place(at.i).x} y={place(at.i).y} width={width} height={height} title={data.series[cur.k]!.name}
          rows={[{ color: seriesColor(cur.k), name: data.axes?.x ?? 'x', value: fmt(cur.x) }, { name: data.axes?.y ?? 'y', value: fmt(cur.y) }]} />
      ) : null} />
    </div>
  );
}

/** a ring's slice from angle a0 to a1 (radians, clockwise from 3 o'clock), between radii r0 and r1 */
export function ringSlice(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  if (a1 - a0 >= Math.PI * 2 - 1e-6) {
    return `M${cx + r1},${cy}A${r1},${r1} 0 1 1 ${cx - r1},${cy}A${r1},${r1} 0 1 1 ${cx + r1},${cy}M${cx + r0},${cy}A${r0},${r0} 0 1 0 ${cx - r0},${cy}A${r0},${r0} 0 1 0 ${cx + r0},${cy}Z`;
  }
  const big = a1 - a0 > Math.PI ? 1 : 0;
  const p = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
  return `M${p(r1, a0)}A${r1},${r1} 0 ${big} 1 ${p(r1, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${big} 0 ${p(r0, a0)}Z`;
}

/** a slice moved `by` px out along `angle`, on a spring with a little bounce */
function Lift({ by, angle, children }: { by: number; angle: number; children: ReactNode }) {
  const [d] = useSpring([by], true, BOUNCY);
  return <g transform={d ? `translate(${(Math.cos(angle) * d!).toFixed(2)} ${(Math.sin(angle) * d!).toFixed(2)})` : undefined}>{children}</g>;
}

/** Shares as a donut (its hole 62% across), the total in the middle, and beside it (under it when narrow) a list of them. */
function Donut({ data, width, height, title }: BodyProps) {
  const t = useT();
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const [hot, setHot] = useState<{ i: number; x: number; y: number } | null>(null);
  const values = data.labels.map((_, i) => Math.max(0, num(data.series[0]?.values[i]) ?? 0));
  const total = values.reduce((a, b) => a + b, 0);
  const wide = width >= 420;
  const listW = wide ? Math.min(340, width * 0.5) : width;
  const listH = values.length * 46;
  const roomW = wide ? width - listW - 32 : width;
  const roomH = wide ? height : Math.max(48, height - listH - 12);
  const size = Math.max(40, Math.min(roomW, roomH));
  const r1 = size / 2;
  const r0 = r1 * 0.62;
  const sharesAreValues = total > 0 && values.every((v) => Math.abs(v - (v / total) * 100) < 0.5);
  const pct = (v: number) => (total > 0 ? `${Math.round((v / total) * 100)}%` : '0%');
  let a = -Math.PI / 2 - (total > 0 ? values[0]! / total : 0) * Math.PI;
  const slices = values.map((v) => { const a0 = a; a += total > 0 ? (v / total) * Math.PI * 2 : 0; return [a0, a] as const; });
  const centreSize = Math.max(12, Math.min(32, r0 * 0.34));
  // the figure in the hole: written out where it fits, shortened (994K) where it would be cut
  const inHole = (v: number) => { const full = fmt(v); return full.length * centreSize * 0.6 <= r0 * 1.7 ? full : fmt(v, true); };
  const centre = hot ? { value: inHole(values[hot.i]!), name: data.labels[hot.i]! } : { value: inHole(total), name: t('dashboard.chart.total') };
  const box = useRef<HTMLDivElement>(null);
  const ring = useRef<SVGSVGElement>(null);
  const drawn = values.flatMap((v, i) => (v > 0 ? [i] : []));
  const onKey = (e: KeyboardEvent) => {
    const k = keyStep(e.key, hot ? drawn.indexOf(hot.i) : null, drawn.length);
    if (k === undefined) return;
    if (k === null) { setHot(null); return; }
    e.preventDefault();
    const i = drawn[k]!;
    const b = box.current!.getBoundingClientRect();
    const c = ring.current!.getBoundingClientRect();
    const mid = (slices[i]![0] + slices[i]![1]) / 2;
    const rr = (r0 + r1) / 2;
    setHot({ i, x: c.left - b.left + r1 + Math.cos(mid) * rr, y: c.top - b.top + r1 + Math.sin(mid) * rr });
  };
  return (
    <div ref={box} tabIndex={0} className={cn('dash-plot absolute inset-0 flex items-center outline-none', wide ? 'flex-row gap-8' : 'flex-col gap-3')} role="img" aria-label={title} onPointerLeave={() => setHot(null)} onKeyDown={onKey} onBlur={() => setHot(null)}>
      <div className="relative flex min-w-0 flex-1 items-center justify-center self-stretch">
        <svg ref={ring} width={size} height={size} className="dash-sweep block shrink-0 overflow-visible" aria-hidden>
          {total > 0 ? values.map((v, i) => (v > 0 ? (
            <Lift key={i} by={hot?.i === i ? 10 : 0} angle={(slices[i]![0] + slices[i]![1]) / 2}>
              <path d={ringSlice(r1, r1, r0, r1, slices[i]![0], slices[i]![1])} fill={seriesColor(i)} opacity={hot && hot.i !== i ? 0.4 : 1} className="transition-opacity duration-150"
                onPointerMove={(e) => { const b = box.current!.getBoundingClientRect(); setHot({ i, x: e.clientX - b.left, y: e.clientY - b.top }); }} />
            </Lift>
          ) : null)) : <path d={ringSlice(r1, r1, r0, r1, 0, Math.PI * 2)} className="fill-[var(--dash-track)]" />}
        </svg>
        {r0 * 2 >= 40 ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <span className="truncate leading-tight font-semibold tabular-nums text-fg" style={{ fontSize: centreSize, maxWidth: r0 * 1.7 }}>{centre.value}</span>
            <span dir="auto" className="truncate text-note text-muted" style={{ maxWidth: r0 * 1.4 }}>{centre.name}</span>
          </div>
        ) : null}
      </div>
      <ul className={cn('flex min-w-0 flex-col', wide ? 'shrink-0' : 'w-full')} style={{ width: listW, maxWidth: 340 }}>
        {values.map((v, i) => (
          <li
            key={i}
            onPointerEnter={() => setHot({ i, x: -1, y: -1 })}
            onPointerLeave={() => setHot(null)}
            className={cn('flex flex-col gap-1.5 rounded-[8px] px-2 py-1.5 text-note transition-opacity duration-150', hot && hot.i !== i && 'opacity-40')}
          >
            <div className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: seriesColor(i) }} />
              <span dir="auto" className="min-w-0 flex-1 truncate font-medium text-fg">{data.labels[i]}</span>
              <span className="shrink-0 tabular-nums text-fg">{fmt(v)}</span>
              {sharesAreValues ? null : <span className="min-w-[4ch] shrink-0 text-end tabular-nums text-muted">{pct(v)}</span>}
            </div>
            <span aria-hidden className="block h-1.5 w-full overflow-hidden rounded-full bg-[var(--dash-track)]">
              <span className="block h-full rounded-full" style={{ width: total > 0 ? `${(v / total) * 100}%` : 0, background: seriesColor(i) }} />
            </span>
          </li>
        ))}
      </ul>
      <HeldTip tip={hot && hot.x >= 0 ? <Tip x={hot.x} y={hot.y} width={width} height={height} title={data.labels[hot.i]} rows={[{ color: seriesColor(hot.i), name: data.series[0]?.name ?? '', value: fmt(values[hot.i]!) }, ...(sharesAreValues ? [] : [{ name: t('dashboard.chart.share'), value: pct(values[hot.i]!) }])]} /> : null} />
    </div>
  );
}

/** a chart that throws while drawing shows one muted line in its card instead of taking the board down */
export class ChartGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
  componentDidCatch(e: unknown): void { console.error('dashboard chart', e); }
  render(): ReactNode { return this.state.failed ? <ChartBroken /> : this.props.children; }
}
function ChartBroken() {
  const t = useT();
  return <p className="text-ui text-muted">{t('dashboard.chart.broken')}</p>;
}
