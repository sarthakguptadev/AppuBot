/**
 * A Dashboard card's chart, drawn in SVG with no library: lines, areas, bars (grouped) or a pie. It fills its card and
 * follows the theme; the series take the card's colour first, then the bot colours.
 */
import { useEffect, useId, useMemo, useRef, useState, type RefObject } from 'react';
import { BOT_COLORS, type DashboardCard } from '@appubot/protocol';

type Chart = NonNullable<DashboardCard['chart']>;

const PAD = { l: 40, r: 10, t: 10, b: 26 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}

const short = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`);

export function seriesColors(chart: Chart, accent?: string): string[] {
  const base = [accent ?? 'var(--ab-accent)', ...BOT_COLORS.filter((c) => c !== accent)];
  return chart.series.map((s, i) => s.color ?? base[i % base.length]!);
}

/** the box's size in pixels, so the chart is drawn at it (text keeps its size, lines their width) */
function useBoxSize(): [RefObject<HTMLDivElement | null>, { w: number; h: number }] {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 240 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => { if (e) setSize({ w: Math.max(80, e.contentRect.width), h: Math.max(60, e.contentRect.height) }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size];
}

export function DashboardChart({ chart, accent }: { chart: Chart; accent?: string }) {
  const gid = useId();
  const [box, { w: W, h: H }] = useBoxSize();
  const colors = seriesColors(chart, accent);
  const stacked = !!chart.stacked && chart.type !== 'line' && chart.type !== 'pie';
  // stacked: each series sits on the ones before it
  const base = useMemo(() => {
    const acc: number[] = [];
    return chart.series.map((s) => s.values.map((v, i) => { const b = stacked ? acc[i] ?? 0 : 0; if (stacked) acc[i] = b + Math.max(0, v); return b; }));
  }, [chart, stacked]);
  const { min, max } = useMemo(() => {
    const all = stacked ? chart.series[0]?.values.map((_, i) => chart.series.reduce((a, s) => a + Math.max(0, s.values[i] ?? 0), 0)) ?? [] : chart.series.flatMap((s) => s.values);
    const lo = Math.min(0, ...all);
    return { min: lo < 0 ? -niceMax(-lo) : 0, max: niceMax(Math.max(0, ...all)) };
  }, [chart, stacked]);

  if (chart.type === 'pie') {
    const s = chart.series[0];
    const total = s ? s.values.reduce((a, b) => a + Math.max(0, b), 0) : 0;
    let angle = -Math.PI / 2;
    const palette = [accent ?? 'var(--ab-accent)', ...BOT_COLORS];
    return (
      <div className="flex h-full min-h-0 items-center gap-4">
        <svg viewBox="-110 -110 220 220" className="h-full max-h-full min-h-0 shrink-0" role="img" aria-label={s?.name}>
          {s && total > 0 ? s.values.map((v, i) => {
            const a = (Math.max(0, v) / total) * Math.PI * 2;
            const x1 = Math.cos(angle) * 100; const y1 = Math.sin(angle) * 100;
            angle += a;
            const x2 = Math.cos(angle) * 100; const y2 = Math.sin(angle) * 100;
            const d = a >= Math.PI * 2 - 1e-6 ? 'M0,-100 A100,100 0 1,1 -0.01,-100 Z' : `M0,0 L${x1},${y1} A100,100 0 ${a > Math.PI ? 1 : 0},1 ${x2},${y2} Z`;
            return <path key={i} d={d} fill={palette[i % palette.length]} stroke="var(--ab-content)" strokeWidth={2} />;
          }) : <circle r={100} fill="color-mix(in srgb, var(--ab-fg) 8%, transparent)" />}
          <circle r={55} fill="var(--ab-content)" />
        </svg>
        <ul className="flex min-w-0 flex-col gap-1 overflow-y-auto text-note">
          {s?.values.map((v, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: palette[i % palette.length] }} />
              <span className="truncate text-fg-2">{chart.labels[i] ?? ''}</span>
              <span className="ms-auto tabular-nums text-muted">{total ? `${Math.round((Math.max(0, v) / total) * 100)} %` : ''}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const n = Math.max(1, chart.labels.length, ...chart.series.map((s) => s.values.length));
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const y = (v: number) => PAD.t + ih - ((v - min) / (max - min || 1)) * ih;
  const xAt = (i: number) => PAD.l + (n === 1 ? iw / 2 : (i / (n - 1)) * iw);
  const ticks = [min, min + (max - min) / 2, max];
  const every = Math.max(1, Math.ceil(n / 8));
  const band = iw / n;
  const barW = stacked ? Math.max(2, band * 0.62) : Math.max(2, (band * 0.72) / Math.max(1, chart.series.length));
  // values written on the chart, when there is room for them
  const labels = !!chart.showValues && n <= 24 && band > 18;

  return (
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      <div ref={box} className="relative min-h-0 flex-1">
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="absolute inset-0" role="img">
        <defs>
          {colors.map((c, i) => (
            <linearGradient key={i} id={`${gid}-${i}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={c} stopOpacity={0.32} />
              <stop offset="100%" stopColor={c} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="color-mix(in srgb, var(--ab-fg) 9%, transparent)" strokeDasharray={t === 0 ? undefined : '3 4'} />
            <text x={PAD.l - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--ab-muted)">{short(t)}</text>
          </g>
        ))}
        {chart.labels.map((l, i) => (i % every === 0 ? (
          <text key={i} x={chart.type === 'bar' ? PAD.l + band * (i + 0.5) : xAt(i)} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--ab-muted)">{l.length > 10 ? `${l.slice(0, 9)}…` : l}</text>
        ) : null))}
        {chart.series.map((s, si) => {
          if (chart.type === 'bar') {
            return s.values.map((v, i) => {
              const b0 = base[si]?.[i] ?? 0;
              const x = stacked ? PAD.l + band * i + (band - barW) / 2 : PAD.l + band * i + (band - barW * chart.series.length) / 2 + barW * si;
              const top = y(Math.max(0, v) + b0); const bottom = y(Math.min(0, v) + b0);
              return (
                <g key={`${si}-${i}`}>
                  <rect x={x} y={top} width={barW} height={Math.max(1, bottom - top)} rx={Math.min(4, barW / 3)} fill={colors[si]} />
                  {labels && (!stacked || si === chart.series.length - 1) ? <text x={x + barW / 2} y={top - 4} textAnchor="middle" fontSize={10} fill="var(--ab-fg-2)">{short(stacked ? v + b0 : v)}</text> : null}
                </g>
              );
            });
          }
          const b = base[si] ?? [];
          const pts = s.values.map((v, i) => `${xAt(i)},${y(v + (b[i] ?? 0))}`);
          const line = `M${pts.join(' L')}`;
          // a stacked area closes on the one under it
          const floor = stacked && si > 0 ? s.values.map((_, i) => `${xAt(i)},${y(b[i] ?? 0)}`).reverse().join(' L') : `${xAt(s.values.length - 1)},${y(Math.max(min, 0))} L${xAt(0)},${y(Math.max(min, 0))}`;
          return (
            <g key={si}>
              {chart.type === 'area' ? <path d={`${line} L${floor} Z`} fill={stacked ? colors[si] : `url(#${gid}-${si})`} fillOpacity={stacked ? 0.35 : undefined} /> : null}
              <path d={line} fill="none" stroke={colors[si]} strokeWidth={2.2} strokeLinejoin="round" strokeLinecap="round" />
              {labels ? s.values.map((v, i) => <text key={i} x={xAt(i)} y={y(v + (b[i] ?? 0)) - 7} textAnchor="middle" fontSize={10} fill="var(--ab-fg-2)">{short(v)}</text>) : null}
            </g>
          );
        })}
      </svg>
      </div>
      {chart.series.length > 1 ? (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-note text-muted">
          {chart.series.map((s, i) => <span key={i} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: colors[i] }} />{s.name}</span>)}
        </div>
      ) : null}
    </div>
  );
}
