/**
 * The Dashboard's richer card bodies: a number's sparkline, progress bars and rings, a bot's own HTML in a sealed frame,
 * an image. Each fills its card and follows its size (the card body is a size container: `cqw`/`cqh`).
 */
import { useEffect, useMemo, useState } from 'react';
import { BOT_COLORS, type DashboardCard } from '@appubot/protocol';

/** A small line of recent values, stretched to its box (its stroke keeps its width). */
export function Sparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${28 - ((v - lo) / span) * 26}`);
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="block h-full w-full overflow-visible" aria-hidden>
      <path d={`M${pts.join(' L')} L100,30 L0,30 Z`} fill={color} opacity={0.12} />
      <path d={`M${pts.join(' L')}`} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

type Progress = NonNullable<DashboardCard['progress']>;

const pct = (v: number, max = 100) => Math.max(0, Math.min(1, v / (max || 100)));
const shown = (v: number, max = 100) => (max === 100 ? `${Math.round(v)} %` : `${+v.toFixed(2)} / ${+max.toFixed(2)}`);

export function ProgressBody({ progress, accent }: { progress: Progress; accent: string }) {
  const palette = [accent, ...BOT_COLORS.filter((c) => c !== accent)];
  const color = (i: number, c?: string) => c ?? palette[i % palette.length]!;
  const items = progress.items;
  if ((progress.style ?? (items.length <= 3 ? 'rings' : 'bars')) === 'rings') {
    return (
      <div className="grid h-full min-h-0 items-center gap-3" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((it, i) => {
          const p = pct(it.value, it.max);
          const r = 42;
          const c = 2 * Math.PI * r;
          return (
            <div key={i} className="flex h-full min-h-0 min-w-0 flex-col items-center justify-center gap-1">
              <div className="relative aspect-square max-h-full min-h-0 w-full max-w-full flex-1 [container-type:size]">
                <svg viewBox="0 0 100 100" className="absolute inset-0 m-auto h-full w-full -rotate-90" aria-hidden>
                  <circle cx={50} cy={50} r={r} fill="none" stroke="color-mix(in srgb, var(--ab-fg) 9%, transparent)" strokeWidth={9} />
                  <circle cx={50} cy={50} r={r} fill="none" stroke={color(i, it.color)} strokeWidth={9} strokeLinecap="round" strokeDasharray={`${c * p} ${c}`} className="transition-[stroke-dasharray] duration-700 ease-out" />
                </svg>
                <span className="absolute inset-0 grid place-items-center font-display font-semibold tabular-nums text-fg" style={{ fontSize: 'clamp(11px, 22cqmin, 40px)' }}>{Math.round(p * 100)}%</span>
              </div>
              {it.label ? <span className="max-w-full truncate text-note font-medium text-fg-2">{it.label}</span> : null}
              {it.caption ? <span className="max-w-full truncate text-[11px] text-muted">{it.caption}</span> : null}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col justify-center gap-2.5 overflow-y-auto">
      {items.map((it, i) => (
        <div key={i} className="min-w-0">
          <div className="mb-1 flex min-w-0 items-baseline gap-2 text-note">
            <span className="min-w-0 flex-1 truncate font-medium text-fg-2">{it.label}</span>
            <span className="shrink-0 tabular-nums text-muted">{it.caption ?? shown(it.value, it.max)}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]">
            <div className="h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct(it.value, it.max) * 100}%`, background: color(i, it.color) }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const THEME_VARS = ['fg', 'fg-2', 'muted', 'accent', 'bg', 'surface', 'surface-2', 'border', 'success', 'warning', 'danger', 'content'] as const;

/** The theme as it is now, again when it changes (the root's class or style). */
function useThemeVars(): string {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const mo = new MutationObserver(() => setTick((n) => n + 1));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme'] });
    return () => mo.disconnect();
  }, []);
  return useMemo(() => {
    const cs = getComputedStyle(document.documentElement);
    const vars = THEME_VARS.map((v) => `--${v === 'content' ? 'bg' : v}:${cs.getPropertyValue(`--ab-${v}`).trim() || 'inherit'};`).join('');
    return `${vars}--font:${getComputedStyle(document.body).fontFamily};`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
}

/**
 * A bot's own HTML: a sealed frame (scripts run, but nothing of the app is reachable and there is no network) that
 * fills the card, with the theme as CSS variables and the frame as a size container.
 */
export function HtmlBody({ html, title, still }: { html: string; title: string; still: boolean }) {
  const vars = useThemeVars();
  const doc = useMemo(() => `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; media-src data: https:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'">
<style>:root{${vars}color-scheme:normal}*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;color:var(--fg);font:13px/1.45 var(--font)}body{container-type:size}</style>
</head><body>${html}</body></html>`, [html, vars]);
  return (
    <iframe
      title={title}
      srcDoc={doc}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      className="block h-full w-full border-0 bg-transparent [color-scheme:normal]"
      // while a card moves, the frame must not catch the pointer
      style={still ? undefined : { pointerEvents: 'none' }}
    />
  );
}

export function ImageBody({ image, title }: { image: NonNullable<DashboardCard['image']>; title: string }) {
  const ok = /^(https:|data:image\/)/i.test(image.url);
  return (
    <figure className="flex h-full min-h-0 flex-col gap-1.5">
      {ok ? <img src={image.url} alt={image.caption ?? title} referrerPolicy="no-referrer" draggable={false} className="min-h-0 w-full flex-1 rounded-lg" style={{ objectFit: image.fit ?? 'cover' }} /> : null}
      {image.caption ? <figcaption className="truncate text-note text-muted">{image.caption}</figcaption> : null}
    </figure>
  );
}
