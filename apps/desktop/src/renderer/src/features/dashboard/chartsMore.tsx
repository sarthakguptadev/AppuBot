// The Dashboard's flow, market and schedule charts: a sankey of flows between named nodes, candlesticks over dates,
// and a gantt of tasks over days, weeks or months that scrolls inside its card. They share charts.tsx's colours,
// tooltip, key stepping and number formats.
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { DashboardChartSchema } from '@appubot/protocol';
import type { z } from 'zod';
import { cn } from '../../components/ui';
import { SEGMENT_RECT, SEGMENT_SIZE, SEGMENT_TRACK_RECT, SegmentChip } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { Glide, HeldTip, Tip, dateLabels, keyStep, niceTicks, seriesColor, unitFormat, useSize, type BodyProps } from './charts';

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
        <g transform="translate(0, 4)" className="dash-reveal">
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
          {lay.nodes.map((n, i) => (
            <g key={i} onPointerMove={(e) => at(e, 'node', i)}>
              <rect x={n.x} y={n.y} width={16} height={n.h} rx={Math.min(4, n.h / 2)} fill={n.colour} />
              <text x={n.x + 22} y={n.y + n.h / 2} dy="0.32em" className="fill-[var(--ab-fg)] text-[12px] font-medium">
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
const PX: Record<Scale, number> = { day: 40, week: 16, month: 4 };
const todayUtc = () => { const d = new Date(); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()); };

/** the scale a span of days opens at: by day up to 21 days, by week up to 120, else by month */
export const ganttScale = (days: number): Scale => (days <= 21 ? 'day' : days <= 120 ? 'week' : 'month');

/**
 * Tasks as 20px bars on 44px rows over a time scale (day, week or month, picked for the span and switchable), the
 * names in a column at the start, today as a line with a button that brings it into view, and earlier days hidden
 * until asked for. Groups take the series colours, with a legend when there are two or more. It scrolls in its card.
 */
export function Gantt({ data, title }: { data: ChartData; title: string }) {
  const t = useT();
  const tasks = data.tasks ?? [];
  const [ref, { width }] = useSize<HTMLDivElement>();
  const groups = [...new Set(tasks.map((k) => k.group ?? ''))];
  const first = Math.min(...tasks.map((k) => dayOf(k.start)));
  const end = Math.max(...tasks.map((k) => dayOf(k.end))) + DAY;
  const [scale, setScale] = useState<Scale>(() => ganttScale((end - first) / DAY));
  const [earlier, setEarlier] = useState(false);
  const [hot, setHot] = useState<{ i: number; x: number; y: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const today = todayUtc();
  const inRange = today >= first && today < end;
  const from = earlier || !inRange ? first : today;
  const shown = tasks.map((k, i) => ({ k, i })).filter(({ k }) => dayOf(k.end) + DAY > from);
  const labelW = Math.max(96, Math.min(232, Math.round(width / 3)));
  const span = Math.max(DAY, end - from);
  const px = Math.max(PX[scale], (width - labelW) / (span / DAY));
  const x = (d: number) => ((d - from) / DAY) * px;
  const timeW = (span / DAY) * px;
  const tall = 24 + shown.length * 44;
  const fmtDay = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const head = new Intl.DateTimeFormat(undefined, scale === 'month' ? { month: 'short', year: 'numeric', timeZone: 'UTC' } : scale === 'week' ? { day: 'numeric', month: 'short', timeZone: 'UTC' } : { day: 'numeric', timeZone: 'UTC' });
  const ticks: number[] = [];
  for (let d = from; d < end; d += DAY) {
    const date = new Date(d);
    if (scale === 'day' || (scale === 'week' && date.getUTCDay() === 1) || (scale === 'month' && date.getUTCDate() === 1)) ticks.push(d);
  }
  if (ticks[0] !== from && (ticks.length === 0 || x(ticks[0]!) >= 64)) ticks.unshift(from);
  useLayoutEffect(() => { scroller.current?.scrollTo({ left: 0 }); }, [scale, earlier]);
  const scales: Scale[] = ['day', 'week', 'month'];
  const onKey = (e: KeyboardEvent) => {
    const k = keyStep(e.key, hot ? shown.findIndex((r) => r.i === hot.i) : null, shown.length);
    if (k === undefined) return;
    if (k === null) { setHot(null); return; }
    e.preventDefault();
    const { k: task, i } = shown[k]!;
    const x0 = Math.max(x(dayOf(task.start)), 0);
    const x1 = x(dayOf(task.end) + DAY);
    const box = scroller.current!;
    const left = labelW + x0;
    if (left < box.scrollLeft + labelW || labelW + x1 > box.scrollLeft + box.clientWidth) box.scrollLeft = Math.max(0, x0 - 24);
    setHot({ i, x: labelW + (x0 + Math.min(x1, x0 + box.clientWidth - labelW)) / 2, y: 24 + k * 44 + 22 });
  };
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div role="radiogroup" aria-label={title} className={SEGMENT_TRACK_RECT}>
          {scales.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={scale === s} onClick={() => setScale(s)} className={cn(SEGMENT_RECT, SEGMENT_SIZE.sm, scale === s ? 'text-fg' : 'text-muted hover:text-fg')}>
              {scale === s ? <SegmentChip rect /> : null}
              <span className="relative">{t(`planning.${s}`)}</span>
            </button>
          ))}
        </div>
        <button type="button" disabled={!inRange} onClick={() => { setEarlier(false); scroller.current?.scrollTo({ left: 0, behavior: 'smooth' }); }} className={cn(SEGMENT_TRACK_RECT, 'h-[30px] px-2.5 text-note font-semibold text-fg disabled:opacity-40')}>
          {t('planning.today')} · {fmtDay.format(new Date(today))}
        </button>
        <button type="button" aria-pressed={earlier} disabled={!inRange} onClick={() => setEarlier((v) => !v)} className={cn(SEGMENT_TRACK_RECT, 'h-[30px] px-2.5 text-note font-semibold disabled:opacity-40', earlier ? 'text-fg' : 'text-muted hover:text-fg')}>
          {t('dashboard.chart.earlier')}
        </button>
        {groups.length > 1 ? (
          <div className="ms-auto flex flex-wrap gap-x-3 gap-y-1">
            {groups.map((g, i) => <span key={i} className="flex items-center gap-1.5 text-[12px] font-medium text-fg"><span aria-hidden className="size-2.5 rounded-full" style={{ background: seriesColor(i) }} />{g}</span>)}
          </div>
        ) : null}
      </div>
      <div ref={ref} className="relative min-h-0 flex-1">
        <div ref={scroller} tabIndex={0} role="region" aria-label={title} className="dash-scroll dash-plot absolute inset-0 overflow-auto outline-none" onPointerLeave={() => setHot(null)} onKeyDown={onKey} onBlur={() => setHot(null)}>
          {width > 0 ? (
            <div className="relative flex" style={{ width: labelW + timeW, height: tall }}>
              <div className="dash-gantt-names flex shrink-0 flex-col" style={{ width: labelW, paddingTop: 24 }}>
                {shown.map(({ k, i }) => <span key={i} dir="auto" className="flex h-11 items-center truncate pe-3 text-[12px] font-medium text-fg">{k.name}</span>)}
              </div>
              <svg width={timeW} height={tall} className="block shrink-0" aria-hidden>
                {ticks.map((d) => (
                  <g key={d}>
                    <line x1={x(d)} x2={x(d)} y1={22} y2={tall} className="dash-gridline" />
                    <text x={x(d) + 4} y={14} className={AXIS}>{head.format(new Date(d))}</text>
                  </g>
                ))}
                {shown.map(({ k, i }, row) => {
                  const g = groups.indexOf(k.group ?? '');
                  const x0 = Math.max(x(dayOf(k.start)), 0);
                  const x1 = x(dayOf(k.end) + DAY);
                  return (
                    <rect key={i} x={x0} y={24 + row * 44 + 12} width={Math.max(4, x1 - x0)} height={20} rx={5} fill={seriesColor(g)} opacity={hot && hot.i !== i ? 0.45 : 1}
                      className="dash-gantt-bar transition-opacity duration-150" style={{ animationDelay: `${Math.round((row / Math.max(1, shown.length - 1)) * 1600)}ms` }}
                      onPointerMove={(e) => { const b = scroller.current!.getBoundingClientRect(); setHot({ i, x: e.clientX - b.left + scroller.current!.scrollLeft, y: e.clientY - b.top + scroller.current!.scrollTop }); }} />
                  );
                })}
                {inRange ? <line x1={x(today)} x2={x(today)} y1={18} y2={tall} stroke="var(--ab-fg)" strokeWidth={1} /> : null}
              </svg>
              <HeldTip tip={hot ? (
                <Tip x={hot.x} y={hot.y} width={labelW + timeW} height={tall} title={tasks[hot.i]!.name}
                  rows={[{ color: seriesColor(groups.indexOf(tasks[hot.i]!.group ?? '')), name: tasks[hot.i]!.group || title, value: `${fmtDay.format(new Date(dayOf(tasks[hot.i]!.start)))} – ${fmtDay.format(new Date(dayOf(tasks[hot.i]!.end)))}` }]} />
              ) : null} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
