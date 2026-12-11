// The Dashboard's flow, market and schedule charts: a sankey of flows between named nodes, candlesticks over dates,
// and a gantt of tasks over days, weeks or months, dragged through time. They share charts.tsx's colours,
// tooltip, key stepping and number formats.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { DashboardChartSchema } from '@appubot/protocol';
import type { z } from 'zod';
import { Icon, cn } from '../../components/ui';
import { ChevronLeft, ChevronRight } from '../../components/ui/icons';
import { SEGMENT_RECT, SEGMENT_SIZE, SEGMENT_TRACK_RECT, SegmentChip } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { reducedMotion, useMorph, useSpring } from './motion';
import { Glide, HeldTip, Tip, dateLabels, niceTicks, seriesColor, unitFormat, useSize, type BodyProps } from './charts';

type ChartData = z.infer<typeof DashboardChartSchema>;

const AXIS = 'fill-[var(--ab-muted)] text-[12px] tabular-nums';
const PLOT = 'dash-plot absolute inset-0 outline-none';
const textW = (s: string) => s.length * 6.6 + 2;

interface SankeyNode { name: string; depth: number; value: number; x: number; y: number; h: number; colour: string }
interface SankeyLink { source: number; target: number; value: number; sy: number; ty: number; w: number }

/** Where a sankey's nodes and bands go: columns by how far each node is from a source, 16px bars 24px apart, bands between. */
export function sankeyLayout(links: NonNullable<ChartData['links']>, width: number, height: number): { nodes: SankeyNode[]; links: SankeyLink[] } {
  const names: string[] = [];
  const index = (n: string) => { let i = names.indexOf(n); if (i < 0) { i = names.length; names.push(n); } return i; };
  const flows = links.filter((l) => l.source !== l.target).map((l) => ({ source: index(l.source), target: index(l.target), value: l.value }));
  const depth = names.map(() => 0);
  for (let pass = 0; pass < names.length; pass++) {
    let moved = false;
    for (const f of flows) if (depth[f.target]! < depth[f.source]! + 1 && depth[f.source]! + 1 < names.length) { depth[f.target] = depth[f.source]! + 1; moved = true; }
    if (!moved) break;
  }
  const value = names.map((_, i) => Math.max(flows.filter((f) => f.target === i).reduce((a, f) => a + f.value, 0), flows.filter((f) => f.source === i).reduce((a, f) => a + f.value, 0)));
  const cols = Math.max(...depth) + 1;
  const byCol = Array.from({ length: cols }, (_, c) => names.map((_, i) => i).filter((i) => depth[i] === c));
  const scale = Math.min(...byCol.map((ids) => (height - 24 * (ids.length - 1)) / Math.max(1e-9, ids.reduce((a, i) => a + value[i]!, 0))));
  const nodes: SankeyNode[] = names.map((name, i) => ({ name, depth: depth[i]!, value: value[i]!, x: cols === 1 ? 0 : (depth[i]! / (cols - 1)) * (width - 16), y: 0, h: Math.max(2, value[i]! * scale), colour: seriesColor(i) }));
  for (const ids of byCol) {
    const total = ids.reduce((a, i) => a + nodes[i]!.h, 0) + 24 * (ids.length - 1);
    let y = Math.max(0, (height - total) / 2);
    for (const i of ids) { nodes[i]!.y = y; y += nodes[i]!.h + 24; }
  }
  const out = names.map(() => 0);
  const inn = names.map(() => 0);
  const bands: SankeyLink[] = [];
  const order = flows.map((f, k) => ({ f, k }));
  const placed = new Map<number, { sy: number; ty: number }>();
  for (const { f, k } of [...order].sort((a, b) => nodes[a.f.target]!.y - nodes[b.f.target]!.y)) { placed.set(k, { sy: nodes[f.source]!.y + out[f.source]!, ty: 0 }); out[f.source]! += f.value * scale; }
  for (const { f, k } of [...order].sort((a, b) => nodes[a.f.source]!.y - nodes[b.f.source]!.y)) { placed.get(k)!.ty = nodes[f.target]!.y + inn[f.target]!; inn[f.target]! += f.value * scale; }
  for (const { f, k } of order) bands.push({ ...f, ...placed.get(k)!, w: Math.max(1, f.value * scale) });
  return { nodes, links: bands };
}

/** Flows between named nodes: 16px bars in columns, joined by bands as thick as each flow, names and values beside. */
export function Sankey({ data, width, height, title }: BodyProps) {
  const t = useT();
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const [hot, setHot] = useState<{ kind: 'link' | 'node'; i: number; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const names = new Set((data.links ?? []).flatMap((l) => [l.source, l.target]));
  const last = Math.max(...[...names].map((n) => textW(n)), 0) + 48;
  const lay = useMemo(() => sankeyLayout(data.links ?? [], Math.max(40, width - last), Math.max(20, height - 8)), [data.links, width, height, last]);
  const at = (e: PointerEvent, kind: 'link' | 'node', i: number) => { const b = box.current!.getBoundingClientRect(); setHot({ kind, i, x: e.clientX - b.left, y: e.clientY - b.top }); };
  // the keys step through the flows, the tooltip at each band's middle
  const step = (e: KeyboardEvent) => {
    const n = lay.links.length;
    if (!n) return;
    if (e.key === 'Escape') { setHot(null); return; }
    const was = hot?.kind === 'link' ? hot.i : null;
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    const i = d ? Math.max(0, Math.min(n - 1, (was ?? (d > 0 ? -1 : n)) + d)) : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (i === null) return;
    e.preventDefault();
    const l = lay.links[i]!;
    const x0 = lay.nodes[l.source]!.x + 16;
    const x1 = lay.nodes[l.target]!.x;
    setHot({ kind: 'link', i, x: (x0 + x1) / 2, y: 4 + (l.sy + l.ty) / 2 + l.w / 2 });
  };
  const outOf = (i: number) => lay.links.filter((l) => l.source === i).reduce((a, l) => a + l.value, 0);
  const link = hot?.kind === 'link' ? lay.links[hot.i] : undefined;
  const node = hot?.kind === 'node' ? lay.nodes[hot.i] : undefined;
  return (
    <div ref={box} className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerLeave={() => setHot(null)} onKeyDown={step} onBlur={() => setHot(null)}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        <g transform="translate(0, 4)">
          <g className="dash-reveal" style={{ animationDuration: '700ms' }}>
          {lay.links.map((l, i) => {
            const s = lay.nodes[l.source]!;
            const d = lay.nodes[l.target]!;
            const x0 = s.x + 16;
            const x1 = d.x;
            const mx = (x0 + x1) / 2;
            const dim = hot && !(hot.kind === 'link' ? hot.i === i : hot.i === l.source || hot.i === l.target);
            return (
              <path key={i} d={`M${x0},${l.sy}C${mx},${l.sy} ${mx},${l.ty} ${x1},${l.ty}V${l.ty + l.w}C${mx},${l.ty + l.w} ${mx},${l.sy + l.w} ${x0},${l.sy + l.w}Z`}
                fill={s.colour} opacity={dim ? 0.12 : 0.32} className="transition-opacity duration-150" onPointerMove={(e) => at(e, 'link', i)} />
            );
          })}
          </g>
          {lay.nodes.map((n, i) => (
            <g key={i} onPointerMove={(e) => at(e, 'node', i)}>
              <rect x={n.x} y={n.y} width={16} height={n.h} rx={Math.min(4, n.h / 2)} fill={n.colour} className="dash-node-in" style={{ animationDelay: `${450 + Math.min(i, 10) * 20}ms` }} />
              <text x={n.x + 22} y={n.y + n.h / 2} dy="0.32em" className="dash-fade fill-[var(--ab-fg)] text-[12px] font-medium" style={{ animationDelay: '800ms', animationDuration: '300ms' }}>
                {n.name}<tspan className="fill-[var(--ab-muted)] font-normal tabular-nums">{`  ${fmt(n.value, true)}`}</tspan>
              </text>
            </g>
          ))}
        </g>
      </svg>
      <HeldTip tip={link ? (
        <Tip x={hot!.x} y={hot!.y} width={width} height={height} title={`${lay.nodes[link.source]!.name} → ${lay.nodes[link.target]!.name}`}
          rows={[{ color: lay.nodes[link.source]!.colour, name: data.series[0]?.name ?? lay.nodes[link.source]!.name, value: fmt(link.value) }, { name: t('dashboard.chart.share'), value: `${Math.round((link.value / (outOf(link.source) || 1)) * 100)}%` }]} />
      ) : node ? (
        <Tip x={hot!.x} y={hot!.y} width={width} height={height} title={node.name} rows={[{ color: node.colour, name: data.series[0]?.name ?? node.name, value: fmt(node.value) }]} />
      ) : null} />
    </div>
  );
}

/** Each day's open, high, low and close as a candle (rising green, falling red), and its volume along the foot. */
export function Candles({ data, width, height, title }: BodyProps) {
  const t = useT();
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const dates = useMemo(() => dateLabels(data.labels), [data.labels]);
  const candles = data.candles ?? [];
  const n = candles.length;
  const [at, setAt] = useState<{ i: number; x: number; y: number } | null>(null);
  if (!n) return null;
  const short = dates?.short ?? data.labels;
  const long = dates?.long ?? data.labels;
  const ticks = niceTicks(Math.min(...candles.map((c) => c.low)), Math.max(...candles.map((c) => c.high)), Math.max(2, Math.min(4, Math.floor((height - 34) / 64))));
  const lo = ticks[0]!;
  const hi = ticks[ticks.length - 1]!;
  const left = Math.max(...ticks.map((v) => textW(fmt(v, true)))) + 12;
  const top = 8;
  const bottom = 26;
  const w = Math.max(1, width - left);
  const most = Math.max(...candles.map((c) => c.volume ?? 0), 0);
  const h = Math.max(1, height - top - bottom);
  const volH = h * 0.18;
  const y = (v: number) => top + h - ((v - lo) / (hi - lo || 1)) * h;
  const band = w / n;
  const body = Math.max(1, Math.min(16, band * 0.6));
  const xAt = (i: number) => left + band * (i + 0.5);
  const every = Math.max(1, Math.ceil((n * (Math.max(...short.map(textW)) + 12)) / w));
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - b.left;
    if (px < left) { setAt(null); return; }
    setAt({ i: Math.max(0, Math.min(n - 1, Math.floor((px - left) / band))), x: px, y: e.clientY - b.top });
  };
  const step = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    const i = d ? Math.max(0, Math.min(n - 1, (at?.i ?? (d > 0 ? -1 : n)) + d)) : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : null;
    if (e.key === 'Escape') { setAt(null); return; }
    if (i === null) return;
    e.preventDefault();
    setAt({ i, x: xAt(i), y: y(candles[i]!.high) });
  };
  const c = at ? candles[at.i] : undefined;
  return (
    <div className={PLOT} tabIndex={0} role="img" aria-label={title} onPointerMove={move} onPointerLeave={() => setAt(null)} onKeyDown={step}>
      <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={left} x2={width} y1={y(v)} y2={y(v)} className="dash-gridline" />
            <text x={left - 12} y={y(v)} dy="0.32em" textAnchor="end" className={AXIS}>{fmt(v, true)}</text>
          </g>
        ))}
        {at ? <Glide to={[left + band * at.i + 1]} on>{([bx]) => <rect x={bx} y={top} width={Math.max(0, band - 2)} height={h} rx={6} className="dash-band" />}</Glide> : null}
        <g className="dash-reveal">{candles.map((k, i) => {
          const up = k.close >= k.open;
          const colour = up ? seriesColor(2) : seriesColor(7);
          const x = xAt(i);
          const vh = most > 0 && k.volume ? (k.volume / most) * volH : 0;
          return (
            <g key={i}>
              {vh ? <rect x={x - body / 2} y={top + h - vh} width={body} height={vh} rx={Math.min(2, body / 4)} fill={colour} opacity={0.35} /> : null}
              <line x1={x} x2={x} y1={y(k.high)} y2={y(k.low)} stroke={colour} strokeWidth={1.5} />
              <rect x={x - body / 2} y={y(Math.max(k.open, k.close))} width={body} height={Math.max(1, Math.abs(y(k.open) - y(k.close)))} rx={Math.min(2, body / 4)} fill={colour} />
            </g>
          );
        })}</g>
        {short.map((l, i) => (i % every === 0 ? <text key={i} x={xAt(i)} y={height - 6} textAnchor="middle" className={AXIS}>{l}</text> : null))}
      </svg>
      <HeldTip tip={at && c ? (
        <Tip x={xAt(at.i)} y={y(c.high)} width={width} height={height} title={long[at.i]}
          rows={[
            { name: t('dashboard.chart.open'), value: fmt(c.open) }, { name: t('dashboard.chart.high'), value: fmt(c.high) },
            { name: t('dashboard.chart.low'), value: fmt(c.low) }, { color: c.close >= c.open ? seriesColor(2) : seriesColor(7), name: t('dashboard.chart.close'), value: fmt(c.close) },
            ...(c.volume !== undefined ? [{ name: t('dashboard.chart.volume'), value: unitFormat()(c.volume, true) }] : []),
          ]} />
      ) : null} />
    </div>
  );
}

type Scale = 'day' | 'week' | 'month';
const DAY = 86_400_000;
const dayOf = (s: string) => Date.UTC(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10)));
const todayUtc = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };

/** the scale a span of days opens at: by day up to 21 days, by week up to 120, else by month */
export const ganttScale = (days: number): Scale => (days <= 21 ? 'day' : days <= 120 ? 'week' : 'month');

/** how many days each scale shows from today, and how far back "earlier days" reaches (a month: to last month's 1st) */
const SPAN: Record<Scale, number> = { day: 7, week: 14, month: 28 };
const backOf = (scale: Scale, today: number): number => {
  if (scale === 'day') return 3;
  if (scale === 'week') return 7;
  const d = new Date(today);
  return Math.round((today - Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)) / DAY);
};
/** the window of days on show, relative to today, and how far "earlier days" is open (0 to 1) */
export interface GanttView { t0: number; t1: number; open: number }
export const ganttView = (scale: Scale, today: number, earlier: boolean): GanttView => ({ t0: earlier ? -backOf(scale, today) : 0, t1: SPAN[scale], open: earlier ? 1 : 0 });
const mixView = (a: GanttView, b: GanttView, p: number): GanttView => ({ t0: a.t0 + (b.t0 - a.t0) * p, t1: a.t1 + (b.t1 - a.t1) * p, open: a.open + (b.open - a.open) * p });
/** how far the view may be dragged: a week past the first and last task, and always back to today */
export const ganttBounds = (first: number, last: number, view: GanttView): [number, number] => [Math.min(0, first - 7 - view.t0), Math.max(0, last + 7 - view.t1)];

type Tier = 'day' | 'week' | 'month';
const TIER_DAYS: Record<Tier, number> = { day: 1, week: 7, month: 30 };
/** a tier's marks fade in as its unit grows past `min` px */
const tierOpacity = (pxPerDay: number, tier: Tier, min: number) => (min <= 0 ? 1 : Math.max(0, Math.min(1, (pxPerDay * TIER_DAYS[tier] - min) / (min * 0.25))));

const ROW = 44;
/** how far a task running off an edge gives way to its date pill, by the px of its bar still in view: fully at 12 or less, not at all from 28 */
const edgeFade = (visible: number) => Math.max(0, Math.min(1, (28 - visible) / 16));
const HEAD = 64;
const FOOT = 40;
const DRAG_PX = 4;
const GLIDE_MS = 260;
const BACK_MS = 450;
const ADJUSTED = 0.25;
const INTRO_MS = 2600;

/**
 * Tasks as 20px bars on 44px rows over a window of days from today (a week by day, two by week, four by month), the
 * names in a column at the start, the months over it and the days under it. The window is dragged (or wheeled
 * sideways) through time, with a glide after a flick; the today button brings it back, or opens and closes the days
 * before today. Weekends are shaded, a task outside the window shows its dates at that edge, and the hovered row and
 * day are marked. Groups take the series colours, with a legend when there are two or more.
 */
export function Gantt({ data, title }: { data: ChartData; title: string }) {
  const t = useT();
  const tasks = data.tasks ?? [];
  const today = todayUtc();
  const rows = useMemo(() => (data.tasks ?? []).map((k) => ({ ...k, from: Math.round((dayOf(k.start) - todayUtc()) / DAY), to: Math.round((dayOf(k.end) - todayUtc()) / DAY) + 1 })), [data.tasks]);
  const first = Math.min(...rows.map((r) => r.from));
  const last = Math.max(...rows.map((r) => r.to));
  const groups = [...new Set(tasks.map((k) => k.group ?? ''))];
  const colour = (g: string | undefined) => seriesColor(Math.max(0, groups.indexOf(g ?? '')));
  const [ref, { width }] = useSize<HTMLDivElement>();
  const [scale, setScale] = useState<Scale>(() => ganttScale(last - first));
  const [earlier, setEarlier] = useState(false);
  const target = useMemo(() => ganttView(scale, today, earlier), [scale, earlier, today]);
  const base = useMorph(target, 'view', mixView);
  const [pan, setPanState] = useState(() => (first > 0 || last < 0 ? first - SPAN[ganttScale(last - first)] * 0.08 : 0));
  const panNow = useRef(pan);
  const anim = useRef(0);
  const setPan = (v: number) => { panNow.current = v; setPanState(v); };
  const [hover, setHover] = useState<{ row: number; x: number } | null>(null);
  const [panning, setPanning] = useState(false);
  const drag = useRef<{ id: number; x: number; pan: number; moved: boolean; samples: { pan: number; at: number }[] } | null>(null);
  const [entering, setEntering] = useState(true);
  useEffect(() => { const id = setTimeout(() => setEntering(false), INTRO_MS); return () => clearTimeout(id); }, []);
  useEffect(() => () => cancelAnimationFrame(anim.current), []);
  const labelW = Math.max(96, Math.min(232, Math.round(width * 0.32)));
  const bodyW = Math.max(1, width - labelW - 2);
  const v0 = base.t0 + pan;
  const v1 = base.t1 + pan;
  const pxd = bodyW / Math.max(1, v1 - v0);
  const X = (d: number) => (d - v0) * pxd;
  const [lo, hi] = ganttBounds(first, last, base);
  const clampPan = (v: number) => Math.max(lo, Math.min(hi, v));
  const stop = () => { cancelAnimationFrame(anim.current); anim.current = 0; };
  const tweenPan = (to: number) => {
    stop();
    const from = panNow.current;
    if (from === to) return;
    if (reducedMotion()) { setPan(to); return; }
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / BACK_MS);
      setPan(from + (to - from) * (1 - (1 - p) ** 4));
      anim.current = p < 1 ? requestAnimationFrame(step) : 0;
    };
    anim.current = requestAnimationFrame(step);
  };
  const glide = (perMs: number) => {
    stop();
    if (reducedMotion()) return;
    const from = panNow.current;
    const to = clampPan(from + perMs * GLIDE_MS * 0.8);
    if (Math.abs(to - from) < 0.01) return;
    const start = performance.now();
    const step = (now: number) => {
      const left = Math.exp(-(now - start) / GLIDE_MS);
      setPan(to - (to - from) * left);
      anim.current = Math.abs(to - from) * left > 0.002 ? requestAnimationFrame(step) : 0;
    };
    anim.current = requestAnimationFrame(step);
  };
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const across = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
      const down = e.shiftKey ? 0 : e.deltaY;
      if (across === 0 || Math.abs(across) <= Math.abs(down)) return;
      e.preventDefault();
      stop();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? bodyW : 1;
      setPan(clampPan(panNow.current + (across * unit) / pxd));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  const rowAt = (e: PointerEvent<HTMLDivElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    const row = Math.floor((e.clientY - b.top) / ROW);
    return row >= 0 && row < rows.length ? { row, x: e.clientX - b.left } : null;
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.pointerType === 'touch') return;
    stop();
    drag.current = { id: e.pointerId, x: e.clientX, pan: panNow.current, moved: false, samples: [] };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d && d.id === e.pointerId) {
      const dx = e.clientX - d.x;
      if (!d.moved && Math.abs(dx) >= DRAG_PX) { d.moved = true; setPanning(true); setHover(null); e.currentTarget.setPointerCapture(e.pointerId); }
      if (d.moved) {
        setPan(clampPan(d.pan - dx / pxd));
        const now = performance.now();
        d.samples = [...d.samples.filter((s) => now - s.at < 100), { pan: panNow.current, at: now }];
        return;
      }
    }
    setHover(rowAt(e));
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) return;
    setPanning(false);
    const a = d.samples[0];
    const b = d.samples.at(-1);
    if (a && b && b.at > a.at && performance.now() - b.at < 100) glide((b.pan - a.pan) / (b.at - a.at));
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!rows.length) return;
    if (e.key === 'Escape') { setHover(null); return; }
    const row = hover?.row ?? 0;
    const day = hover ? Math.floor(v0 + hover.x / pxd) : Math.max(0, Math.ceil(v0));
    const to = e.key === 'ArrowDown' ? [hover ? row + 1 : row, day] : e.key === 'ArrowUp' ? [row - 1, day] : e.key === 'ArrowRight' ? [row, hover ? day + 1 : day] : e.key === 'ArrowLeft' ? [row, day - 1] : null;
    if (!to) return;
    e.preventDefault();
    const d = Math.min(Math.ceil(v1) - 1, Math.max(Math.floor(v0), to[1]!));
    setHover({ row: Math.min(rows.length - 1, Math.max(0, to[0]!)), x: (d + 0.5 - v0) * pxd });
  };
  const adjusted = Math.abs(pan) >= ADJUSTED;
  const toToday = () => { if (adjusted) tweenPan(0); else setEarlier((v) => !v); };
  const pickScale = (next: Scale) => { if (next === scale) return; setScale(next); tweenPan(0); };
  const hoverDay = hover ? Math.floor(v0 + hover.x / pxd) : null;
  const hit = hover && hoverDay !== null ? rows[hover.row] : undefined;
  const onBar = hit && hover && v0 + hover.x / pxd >= hit.from - 4 / pxd && v0 + hover.x / pxd <= hit.to + 4 / pxd ? hit : undefined;
  const fmtDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const fmtNum = new Intl.DateTimeFormat(undefined, { day: 'numeric', timeZone: 'UTC' });
  const fmtMonth = new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' });
  const dateAt = (d: number) => new Date(today + d * DAY);
  const days: number[] = [];
  for (let d = Math.floor(v0) - 1; d <= Math.ceil(v1) + 1; d++) days.push(d);
  const tierOf = (d: number): Tier => { const x = dateAt(d); return x.getUTCDate() === 1 ? 'month' : x.getUTCDay() === 1 ? 'week' : 'day'; };
  const months = [days[0]!, ...days.filter((d, i) => i > 0 && dateAt(d).getUTCDate() === 1)].map((d) => {
    const x = dateAt(d);
    const start = Math.round((Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), 1) - today) / DAY);
    const next = Math.round((Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 1) - today) / DAY);
    return { start, next, label: fmtMonth.format(x) };
  });
  const open = base.open;
  const away = v0 > ADJUSTED ? 1 : v1 < 1 - ADJUSTED ? -1 : 0;
  const chevron = away === 1 ? 180 : away === -1 ? 0 : 180 + open * 180;
  const todayLabel = adjusted ? t('dashboard.chart.backToToday') : earlier ? t('dashboard.chart.hideEarlier') : t('dashboard.chart.earlier');
  const range = (r: (typeof rows)[number]) => (r.start === r.end ? fmtDay.format(new Date(dayOf(r.start))) : `${fmtDay.format(new Date(dayOf(r.start)))} – ${fmtDay.format(new Date(dayOf(r.end)))}`);
  const bandY = useSpring([(hover?.row ?? 0) * ROW], hover !== null);
  const scales: Scale[] = ['day', 'week', 'month'];
  return (
    <div className={cn('dash-gantt flex h-full min-h-0 flex-col gap-2', entering && 'dash-gantt-in', panning && 'dash-gantt-panning')}>
      <div className="flex shrink-0 flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label={title} className={SEGMENT_TRACK_RECT}>
          {scales.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={scale === s} onClick={() => pickScale(s)} className={cn(SEGMENT_RECT, SEGMENT_SIZE.sm, scale === s ? 'text-fg' : 'text-muted hover:text-fg')}>
              {scale === s ? <SegmentChip rect /> : null}
              <span className="relative">{t(`planning.${s}`)}</span>
            </button>
          ))}
        </div>
        {groups.length > 1 ? (
          <div className="ms-auto flex flex-wrap gap-x-3 gap-y-1">
            {groups.map((g, i) => <span key={i} className="flex items-center gap-1.5 text-[12px] font-medium text-fg"><span aria-hidden className="size-2.5 rounded-full" style={{ background: seriesColor(i) }} />{g}</span>)}
          </div>
        ) : null}
      </div>
      <div className="dash-scroll relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div ref={ref} className="dash-gantt-frame" style={{ gridTemplateColumns: `${labelW}px minmax(0, 1fr)`, gridTemplateRows: `${HEAD}px ${rows.length * ROW}px ${FOOT}px` }}>
          {width > 0 ? (
            <>
              <div className="dash-gantt-corner" aria-hidden>{t('dashboard.chart.task')}</div>
              <div className="dash-gantt-head">
                {months.map((m, i) => (
                  <span key={m.start} className="dash-gantt-month" style={{ left: Math.min(Math.max(X(m.start), 0), X(m.next) - 56), animationDelay: `${300 + i * 80}ms` }}>{m.label}</span>
                ))}
                <button type="button" aria-label={todayLabel} onClick={toToday} className="dash-gantt-today"
                  style={{ left: Math.max(0, Math.min(X(0), bodyW - 128)), translate: `calc(${open} * -50% + ${(1 - open) * 6}px) 0`, '--open': open } as CSSProperties}>
                  <span className="dash-gantt-chevron" style={{ rotate: `${chevron}deg` }}><Icon icon={ChevronRight} size={14} /></span>
                  <span>{t('planning.today')}</span>
                  <span className="dash-gantt-today-date">{fmtDay.format(new Date(today))}</span>
                </button>
              </div>
              <div className="dash-gantt-labels" aria-hidden>
                {rows.map((r, i) => (
                  <div key={i} dir="auto" className={cn('dash-gantt-label', hover && hover.row !== i && 'dash-dimmed')} style={{ animationDelay: `${100 + Math.min(i, 24) * 35}ms` }}>
                    <span className="truncate">{r.name}</span>
                  </div>
                ))}
              </div>
              <div ref={body} className="dash-gantt-body dash-plot" role="img" aria-label={title} tabIndex={0}
                onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
                onPointerLeave={() => { if (!drag.current) setHover(null); }} onBlur={() => setHover(null)} onKeyDown={onKey}>
                <div className={cn('dash-gantt-band', hover && 'dash-on')} style={{ transform: `translateY(${bandY[0]}px)` }} />
                <div className="absolute inset-0" style={{ opacity: tierOpacity(pxd, 'day', 12) }}>
                  {days.filter((d) => dateAt(d).getUTCDay() === 6 || (d === days[0] && dateAt(d).getUTCDay() === 0)).map((d) => (
                    <span key={d} className="dash-gantt-weekend" style={{ left: X(d), width: (dateAt(d).getUTCDay() === 6 ? 2 : 1) * pxd }} />
                  ))}
                </div>
                {days.map((d) => { const tier = tierOf(d); return <span key={d} className={`dash-gantt-line dash-${tier}`} style={{ left: X(d), opacity: tierOpacity(pxd, tier, tier === 'month' ? 0 : tier === 'week' ? 32 : 28) }} />; })}
                {rows.map((r, i) => {
                  const before = X(r.from) < 0 ? edgeFade(X(r.to)) : 0;
                  const after = X(r.to) > bodyW ? edgeFade(bodyW - X(r.from)) : 0;
                  return (
                    <div key={i} className={cn('dash-gantt-row', hover && hover.row !== i && 'dash-dimmed')} style={{ top: i * ROW, animationDelay: `${150 + Math.min(i, 24) * 35}ms` }}>
                      <span className="dash-gantt-track" style={{ left: X(r.from) + 1 - 3, width: (r.to - r.from) * pxd - 2 + 6, opacity: 1 - Math.max(before, after) }} />
                      <span className={cn('dash-gantt-bar', onBar === r && 'dash-on')} style={{ left: X(r.from) + 1, width: Math.max(4, (r.to - r.from) * pxd - 2), background: colour(r.group), opacity: 1 - Math.max(before, after) }} />
                      <span className="dash-gantt-off dash-before" style={{ opacity: before }}><Icon icon={ChevronLeft} size={12} />{range(r)}</span>
                      <span className="dash-gantt-off dash-after" style={{ opacity: after }}>{range(r)}<Icon icon={ChevronRight} size={12} /></span>
                    </div>
                  );
                })}
                <span className={cn('dash-gantt-cross', hover && !panning && 'dash-on')} style={{ left: X((hoverDay ?? 0) + 0.5) }} />
              </div>
              <div className="dash-gantt-foot-corner" aria-hidden />
              <div className="dash-gantt-foot" aria-hidden>
                <div className="dash-gantt-ticks">
                  {days.map((d) => {
                    const tier = dateAt(d).getUTCDay() === 1 ? 'week' : 'day';
                    const near = hoverDay !== null && Math.abs(d - hoverDay) * pxd < 80;
                    return <span key={d} className={`dash-gantt-tick dash-${tier}`} style={{ left: X(d + 0.5), opacity: tierOpacity(pxd, tier, tier === 'day' ? 40 : 56) }}><span className={cn(near && 'opacity-0', 'transition-opacity duration-200')}>{tier === 'week' ? fmtDay.format(dateAt(d)) : fmtNum.format(dateAt(d))}</span></span>;
                  })}
                </div>
                <span className={cn('dash-gantt-pill', hover && !panning && 'dash-on')} style={{ left: X((hoverDay ?? 0) + 0.5) }}>{fmtDay.format(dateAt(hoverDay ?? 0))}</span>
              </div>
              <div className="dash-gantt-over" aria-hidden><span className="dash-gantt-now" style={{ left: X(0), opacity: open }} /></div>
              <HeldTip tip={onBar && hover && !panning ? (
                <Tip x={labelW + hover.x} y={HEAD + (hover.row + 0.5) * ROW} width={width} height={HEAD + rows.length * ROW + FOOT} title={onBar.name}
                  rows={[{ color: colour(onBar.group), name: onBar.group || title, value: range(onBar) }]} />
              ) : null} />
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
