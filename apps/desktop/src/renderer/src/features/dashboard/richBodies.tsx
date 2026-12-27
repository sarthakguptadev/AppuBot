// The Dashboard's richer cards (protocol dashboard.ts): code in the chat's frame, a Mermaid diagram, a row of numbers, a
// gauge, a calendar heatmap, a timeline, a small kanban board, and a video or a sound the computer keeps. Each fills its
// card's body; colours are the board's (dashboard.css), so they follow light and dark.
import { useMemo, useState, type KeyboardEvent } from 'react';
import type { DashboardCard, DashboardTone } from '@appubot/protocol';
import { ArrowDown, ArrowUp } from '../../components/ui/icons';
import { Icon, Tooltip, cn } from '../../components/ui';
import { CodeView } from '../chat/Markdown';
import { MermaidSvg, useMermaid } from '../chat/MermaidDiagram';
import { fileUrl } from '../../lib/gateway';
import { HeldTip, Tip, keyStep, ringSlice, seriesColor, unitFormat, useSize } from '../../components/charts/charts';
import { useT } from '../../lib/i18n';
import { formatNumber } from './dashboardLayout';

type Data<K extends DashboardCard['kind']> = Extract<DashboardCard, { kind: K }>['data'];

export const TONE: Record<DashboardTone, string> = { ok: 'var(--dash-3)', warn: 'var(--dash-4)', bad: 'var(--ab-danger)', info: 'var(--dash-2)' };
const QUIET = 'color-mix(in srgb, var(--ab-fg) 22%, transparent)';

/** code under the card's title: the frame runs to the card's edges, its corners the card's own */
export function CodeBody({ data }: { data: Data<'code'> }) {
  return (
    <div className="dash-bleed">
      <CodeView code={data.code} fence={data.language} label={data.filename} wrapped={data.wrap} className="h-full rounded-none rounded-b-[var(--dash-r-foot)] border-x-0 border-b-0" />
    </div>
  );
}

/** the diagram, fitted to the card; one that can't be drawn shows its source and why */
export function MermaidBody({ data }: { data: Data<'mermaid'> }) {
  const drawn = useMermaid(data.source, true);
  if (drawn && !drawn.ok) {
    return (
      <div className="dash-bleed">
        <CodeView code={data.source} fence="mermaid" className="h-full rounded-none rounded-b-[var(--dash-r-foot)] border-x-0 border-b-0" />
      </div>
    );
  }
  return <div className="dash-mermaid dash-scroll grid h-full place-items-center overflow-auto">{drawn?.ok ? <MermaidSvg svg={drawn.svg} /> : null}</div>;
}

export function KpisBody({ data }: { data: Data<'kpis'> }) {
  return (
    <div className="dash-scroll grid h-full content-start gap-x-4 gap-y-3 overflow-y-auto [grid-template-columns:repeat(auto-fill,minmax(112px,1fr))]">
      {data.items.map((it, i) => {
        const value = typeof it.value === 'number' ? formatNumber(it.value, true) : it.value;
        const tone = it.trend === 'up' ? 'text-success' : it.trend === 'down' ? 'text-danger' : 'text-muted';
        return (
          <div key={i} className="flex min-w-0 flex-col gap-0.5">
            <span dir="auto" className="truncate text-note text-muted">{it.label}</span>
            <div className="flex min-w-0 items-baseline gap-1">
              <span dir="auto" className="truncate font-display text-[22px] leading-[1.1] font-semibold tracking-[-0.03em] tabular-nums text-fg">{value}</span>
              {it.unit ? <span dir="auto" className="shrink-0 text-note text-muted">{it.unit}</span> : null}
            </div>
            {it.change ? (
              <span className={cn('inline-flex items-center gap-0.5 text-note font-medium tabular-nums', tone)}>
                {it.trend === 'up' ? <Icon icon={ArrowUp} size={11} /> : it.trend === 'down' ? <Icon icon={ArrowDown} size={11} /> : null}
                {it.change}
              </span>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** a 240° dial: the track, the share filled in the card's tone, the value in its middle */
/** A value on a 270° arc of 40 notches, filled up to it, the value in the middle and the two ends under the arc. */
export function GaugeBody({ data, title = '' }: { data: Data<'gauge'>; title?: string }) {
  const t = useT();
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const [ref, { width, height }] = useSize<HTMLDivElement>();
  const [hot, setHot] = useState<{ part: 'done' | 'left'; x: number; y: number } | null>(null);
  const min = data.min ?? 0;
  const max = data.max ?? Math.max(100, data.value);
  const share = max > min ? Math.max(0, Math.min(1, (data.value - min) / (max - min))) : 0;
  const filled = Math.round(share * NOTCHES);
  const r = Math.max(16, Math.min(width / 2 - 4, (height - 24) / 1.72));
  const cy = Math.max(r, (height - (r * 1.72 + 20)) / 2 + r);
  const cx = width / 2;
  const rad = (deg: number) => ((deg - 90) * Math.PI) / 180;
  const step = 270 / NOTCHES;
  const colour = data.tone ? TONE[data.tone] : seriesColor(0);
  const end = (deg: number): [number, number] => [cx + Math.cos(rad(deg)) * r * 0.84, cy + Math.sin(rad(deg)) * r * 0.84 + 18];
  const [lx, ly] = end(-135);
  const [rx, ry] = end(135);
  const left = max - Math.max(min, Math.min(max, data.value));
  const centre = hot?.part === 'left' ? { value: fmt(left), name: t('dashboard.chart.remaining') } : { value: fmt(data.value), name: data.label };
  const pct = (v: number) => (max > min ? `${Math.round((v / (max - min)) * 100)}%` : '–');
  const parts = [...(filled > 0 ? ['done' as const] : []), ...(filled < NOTCHES ? ['left' as const] : [])];
  const onKey = (e: KeyboardEvent) => {
    const k = keyStep(e.key, hot ? parts.indexOf(hot.part) : null, parts.length);
    if (k === undefined) return;
    if (k === null) { setHot(null); return; }
    e.preventDefault();
    const part = parts[k]!;
    const deg = -135 + (part === 'done' ? filled / 2 : (filled + NOTCHES) / 2) * step;
    setHot({ part, x: cx + Math.cos(rad(deg)) * r * 0.84, y: cy + Math.sin(rad(deg)) * r * 0.84 });
  };
  return (
    <div ref={ref} tabIndex={0} className="dash-plot relative h-full min-h-0 outline-none" role="img" aria-label={`${fmt(data.value)} (${formatNumber(min)}–${formatNumber(max)})`} onPointerLeave={() => setHot(null)} onKeyDown={onKey} onBlur={() => setHot(null)}>
      {width > 0 && height > 0 ? (
        <svg width={width} height={height} className="absolute inset-0 overflow-visible" aria-hidden>
          {Array.from({ length: NOTCHES }, (_, k) => {
            const a0 = -135 + k * step + step * 0.18;
            const done = k < filled;
            return (
              <path key={k} d={ringSlice(cx, cy, r * 0.68, r, rad(a0), rad(a0 + step * 0.64))} fill={done ? colour : 'var(--dash-track)'}
                opacity={hot && (hot.part === 'done') !== done ? 0.45 : 1} className={done ? 'dash-notch transition-opacity duration-150' : 'transition-opacity duration-150'} style={done ? { animationDelay: `${120 + k * 22}ms` } : undefined}
                onPointerMove={(e) => { const b = e.currentTarget.ownerSVGElement!.getBoundingClientRect(); setHot({ part: done ? 'done' : 'left', x: e.clientX - b.left, y: e.clientY - b.top }); }} />
            );
          })}
          <text x={lx} y={ly} textAnchor="middle" className="fill-[var(--ab-muted)] text-[12px] tabular-nums">{fmt(min, true)}</text>
          <text x={rx} y={ry} textAnchor="middle" className="fill-[var(--ab-muted)] text-[12px] tabular-nums">{fmt(max, true)}</text>
        </svg>
      ) : null}
      <div className="pointer-events-none absolute inset-x-0 flex flex-col items-center" style={{ top: cy, transform: 'translateY(-50%)' }}>
        <span className="max-w-[70%] truncate leading-tight font-semibold tabular-nums text-fg" style={{ fontSize: Math.max(14, Math.min(28, r * 0.24)) }}>{centre.value}</span>
        {centre.name ? <span dir="auto" className="max-w-[60%] truncate text-[12px] text-muted">{centre.name}</span> : null}
      </div>
      <HeldTip tip={hot ? (
        <Tip x={hot.x} y={hot.y} width={width} height={height} title={data.label ?? title}
          rows={[
            { color: hot.part === 'done' ? colour : 'var(--dash-track)', name: hot.part === 'done' ? (data.label ?? title) : t('dashboard.chart.remaining'), value: fmt(hot.part === 'done' ? data.value : left) },
            { name: t('dashboard.chart.share'), value: pct(hot.part === 'done' ? data.value - min : left) },
            { name: t('dashboard.chart.max'), value: fmt(max) },
          ]} />
      ) : null} />
    </div>
  );
}

const NOTCHES = 40;

const DAY_MS = 86_400_000;
const dayOf = (date: string): number => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));

/** The days as a calendar of weeks (a column a week, Monday on top), in four shades by how much each holds. */
export function heatmapGrid(days: Data<'heatmap'>['days']): { weeks: number; cells: { date: string; value: number; week: number; weekday: number; level: number }[] } {
  if (!days.length) return { weeks: 0, cells: [] };
  const values = new Map<number, number>();
  for (const d of days) values.set(dayOf(d.date), (values.get(dayOf(d.date)) ?? 0) + d.value);
  const keys = [...values.keys()].sort((a, b) => a - b);
  const weekdayOf = (t: number) => (new Date(t).getUTCDay() + 6) % 7;
  const first = keys[0]! - weekdayOf(keys[0]!) * DAY_MS;
  const last = keys.at(-1)!;
  const hi = Math.max(...values.values(), 0);
  const cells = [];
  for (let t = first; t <= last; t += DAY_MS) {
    const value = values.get(t) ?? 0;
    const i = Math.round((t - first) / DAY_MS);
    cells.push({ date: new Date(t).toISOString().slice(0, 10), value, week: Math.floor(i / 7), weekday: i % 7, level: value > 0 && hi > 0 ? Math.max(1, Math.ceil((value / hi) * 4)) : 0 });
  }
  return { weeks: cells.at(-1)!.week + 1, cells };
}

const EMPTY = 'color-mix(in srgb, var(--ab-fg) 7%, transparent)';
const LEVEL = [EMPTY, ...[30, 55, 80].map((p) => `color-mix(in srgb, var(--chart-1) ${p}%, ${EMPTY})`), 'var(--chart-1)'];

/** A calendar of days: weekdays down the start, a column a week, the months over it; five shades, Less to More under it. */
export function HeatmapBody({ data, title = '' }: { data: Data<'heatmap'>; title?: string }) {
  const t = useT();
  const fmt = useMemo(() => unitFormat(data.unit), [data.unit]);
  const [ref, { height }] = useSize<HTMLDivElement>();
  const [hot, setHot] = useState<{ i: number; x: number; y: number } | null>(null);
  const { weeks, cells } = useMemo(() => heatmapGrid(data.days), [data.days]);
  const gap = 2;
  const head = 18;
  const foot = 28;
  const cell = Math.max(8, Math.min(40, Math.floor((height - head - foot - gap * 6 - 4) / 7)));
  const side = 34;
  const at = (week: number) => side + week * (cell + gap);
  const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
  const days = Array.from({ length: 7 }, (_, i) => weekday.format(new Date(Date.UTC(2024, 0, 1 + i))));
  const monthName = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' });
  const months = cells.filter((c, i) => c.weekday === 0 && (i === 0 || c.date.slice(5, 7) !== cells[i - 7]?.date.slice(5, 7)));
  const long = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
  const gridW = side + weeks * (cell + gap);
  const gridH = head + 7 * (cell + gap);
  const onKey = (e: KeyboardEvent) => {
    const k = keyStep(e.key, hot?.i ?? null, cells.length);
    if (k === undefined) return;
    if (k === null) { setHot(null); return; }
    e.preventDefault();
    const c = cells[k]!;
    const x = at(c.week) + cell / 2;
    const y = head + c.weekday * (cell + gap) + cell / 2;
    const box = ref.current!;
    if (x - cell < box.scrollLeft || x + cell > box.scrollLeft + box.clientWidth) box.scrollLeft = x - box.clientWidth / 2;
    setHot({ i: k, x, y });
  };
  return (
    <div className="relative h-full min-h-0">
    <div ref={ref} tabIndex={0} role="region" aria-label={title} className="dash-scroll dash-plot absolute inset-0 overflow-auto outline-none" onPointerLeave={() => setHot(null)} onKeyDown={onKey} onBlur={() => setHot(null)}>
      {height > 0 && weeks ? (
        <div className="relative" style={{ width: gridW, minHeight: gridH + foot }}>
          <svg width={gridW} height={gridH} className="block" aria-hidden>
            {months.map((c) => <text key={c.date} x={at(c.week)} y={12} className="fill-[var(--ab-muted)] text-[12px]">{monthName.format(new Date(`${c.date}T00:00:00Z`))}</text>)}
            {days.map((d, i) => (cell >= 14 || i % 2 === 0 ? <text key={i} x={0} y={head + i * (cell + gap) + cell / 2} dy="0.32em" className="fill-[var(--ab-muted)] text-[12px]">{d}</text> : null))}
            {cells.map((c, i) => (
              <rect key={c.date} x={at(c.week)} y={head + c.weekday * (cell + gap)} width={cell} height={cell} rx={2} fill={LEVEL[c.level]} className="dash-fade" style={{ animationDelay: `${c.weekday * 70}ms` }}
                onPointerMove={(e) => { const b = ref.current!.getBoundingClientRect(); setHot({ i, x: e.clientX - b.left + ref.current!.scrollLeft, y: e.clientY - b.top + ref.current!.scrollTop }); }} />
            ))}
          </svg>
          <div className="mt-2 flex items-center justify-end gap-1.5 text-[12px] text-muted">
            <span>{t('dashboard.chart.less')}</span>
            {LEVEL.map((c, i) => <span key={i} aria-hidden className="size-2.5 rounded-[2px]" style={{ background: c }} />)}
            <span>{t('dashboard.chart.more')}</span>
          </div>
          <HeldTip tip={hot ? <Tip x={hot.x} y={hot.y} width={gridW} height={gridH + foot} title={long.format(new Date(`${cells[hot.i]!.date}T00:00:00Z`))} rows={[{ color: LEVEL[cells[hot.i]!.level], name: title, value: fmt(cells[hot.i]!.value) }]} /> : null} />
        </div>
      ) : null}
    </div>
    </div>
  );
}

export function TimelineBody({ data }: { data: Data<'timeline'> }) {
  return (
    <ol className="dash-scroll flex h-full flex-col overflow-y-auto">
      {data.items.map((it, i) => (
        <li key={i} className="relative flex gap-3 pb-3 last:pb-0">
          <span aria-hidden className="relative flex w-2.5 shrink-0 justify-center pt-[5px]">
            <span className="relative z-10 size-2.5 rounded-full ring-[3px] ring-[var(--dash-card)]" style={{ background: it.tone ? TONE[it.tone] : QUIET }} />
            {i < data.items.length - 1 ? <span className="absolute top-[14px] -bottom-[3px] w-px bg-[var(--dash-grid)]" /> : null}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              <span dir="auto" className="min-w-0 truncate text-ui text-fg-2">{it.title}</span>
              <span dir="auto" className="shrink-0 text-note tabular-nums text-muted">{it.time}</span>
            </div>
            {it.detail ? <span dir="auto" className="text-note text-muted">{it.detail}</span> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function KanbanBody({ data }: { data: Data<'kanban'> }) {
  return (
    <div className="dash-scroll flex h-full min-h-0 gap-2 overflow-x-auto">
      {data.columns.map((col, i) => (
        <section key={i} aria-label={col.name} className="dash-lane squircle flex min-w-[148px] flex-1 flex-col gap-1.5 p-1.5">
          <header className="flex min-w-0 items-center gap-1.5 px-1.5 pt-0.5 pb-0.5">
            {col.tone ? <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: TONE[col.tone] }} /> : null}
            <span dir="auto" className="min-w-0 flex-1 truncate text-note font-medium text-fg-2">{col.name}</span>
            <span className="shrink-0 text-note tabular-nums text-muted">{col.cards.length}</span>
          </header>
          <ul className="dash-scroll flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto">
            {col.cards.map((c, j) => (
              <li key={j} className="dash-lane-card squircle flex min-w-0 flex-col gap-0.5 px-2.5 py-2">
                <div className="flex min-w-0 items-start gap-1.5">
                  {c.tone ? <span aria-hidden className="mt-[6px] size-1.5 shrink-0 rounded-full" style={{ background: TONE[c.tone] }} /> : null}
                  <span dir="auto" className="min-w-0 flex-1 text-ui leading-snug text-fg-2">{c.text}</span>
                </div>
                {c.meta ? <span dir="auto" className="text-note tabular-nums text-muted">{c.meta}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** a video plays in the card; a sound gets its name over the player */
export function MediaBody({ data }: { data: Data<'media'> }) {
  const src = fileUrl(data.url);
  if (data.type === 'video') {
    return <video src={src} controls playsInline preload="metadata" aria-label={data.name} className="squircle h-full w-full rounded-[var(--dash-r-in)] bg-black object-contain" />;
  }
  return (
    <div className="flex h-full min-h-0 flex-col justify-center gap-2">
      {data.name ? (
        <Tooltip label={data.name}>
          <span dir="auto" className="truncate text-ui text-fg-2">{data.name}</span>
        </Tooltip>
      ) : null}
      <audio src={src} controls preload="metadata" aria-label={data.name} className="dash-audio w-full" />
    </div>
  );
}
