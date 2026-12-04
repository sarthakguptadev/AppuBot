/**
 * Charts drawn as SVG, our own: bars (grouped, stacked, sideways), lines, areas, pies and donuts, scatter plots. The
 * same drawing goes into a dashboard tile (colours as the page's theme variables, so it follows light and dark), a
 * PDF (the print colours) and a Word file (as a picture). Every mark carries a <title>, the hover's tooltip.
 */
import type { ChartSpec } from '@appubot/protocol';
import { esc, formatValue } from './format';

export interface ChartPalette { fg: string; muted: string; grid: string; series: readonly string[]; font: string; ground: string }

export const PAGE_PALETTE: ChartPalette = {
  fg: 'var(--fg)', muted: 'var(--muted)', grid: 'var(--border)', font: 'var(--font)', ground: 'var(--surface-2)',
  series: ['var(--c1)', 'var(--c2)', 'var(--c3)', 'var(--c4)', 'var(--c5)', 'var(--c6)'],
};

/** the light theme's own colours, for paper */
export const PRINT_SERIES = ['#ee7944', '#2e8eff', '#3f9f1f', '#d99a1a', '#8a5cf6', '#e0457b'] as const;
export const PRINT_FONT = '-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif';
export const PRINT_PALETTE: ChartPalette = { fg: '#1c1c1c', muted: '#6e6e6e', grid: '#e4e4e4', font: PRINT_FONT, ground: '#ffffff', series: PRINT_SERIES };

const FONT = 11;
/** a character's width at FONT, near enough to keep labels apart */
const CHAR_W = 6.1;
const textW = (s: string): number => s.length * CHAR_W;

function clip(s: string, maxW: number): string {
  if (textW(s) <= maxW) return s;
  const n = Math.max(1, Math.floor(maxW / CHAR_W) - 1);
  return `${s.slice(0, n)}…`;
}

/** Round steps for an axis from lo to hi: about `count` of them, at 1, 2, 2.5 or 5 times a power of ten. */
export function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
  if (lo === hi) {
    if (lo === 0) return [0, 1];
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  const out: number[] = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Math.round(v / step) * step);
  if (out[out.length - 1]! < hi) out.push(out[out.length - 1]! + step);
  return out;
}

const colour = (p: ChartPalette, i: number): string => p.series[i % p.series.length]!;
const n2 = (v: number): string => (Math.round(v * 10) / 10).toString();
const labelOf = (v: string | number): string => (typeof v === 'number' ? formatValue(v) : v);

interface Frame { w: number; h: number; p: ChartPalette; spec: ChartSpec }

function legend(f: Frame, names: string[]): { svg: string; h: number } {
  if (names.length < 2) return { svg: '', h: 0 };
  let x = 0, row = 0;
  const parts: string[] = [];
  names.forEach((name, i) => {
    const label = clip(name, 160);
    const w = 14 + textW(label) + 14;
    if (x > 0 && x + w > f.w) { x = 0; row++; }
    const y = row * 18;
    parts.push(`<rect x="${n2(x)}" y="${y + 1}" width="9" height="9" rx="2" style="fill:${colour(f.p, i)}"/><text x="${n2(x + 14)}" y="${y + 9.5}" style="fill:${f.p.muted}">${esc(label)}</text>`);
    x += w;
  });
  return { svg: parts.join(''), h: (row + 1) * 18 + 6 };
}

function svg(f: Frame, body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f.w} ${f.h}" width="100%" role="img" aria-label="${esc(f.spec.title ?? f.spec.type)}" style="display:block;max-width:100%;height:auto;overflow:visible;font-family:${esc(f.p.font)};font-size:${FONT}px;font-variant-numeric:tabular-nums">${body}</svg>`;
}

/** The chart as an SVG element `width` × `height` (it scales to the width it is given). */
export function chartSvg(spec: ChartSpec, o: { width: number; height: number; palette: ChartPalette }): string {
  const f: Frame = { w: o.width, h: o.height, p: o.palette, spec };
  return spec.type === 'pie' || spec.type === 'donut' ? pie(f) : axes(f);
}

function pie(f: Frame): string {
  const { spec, p } = f;
  const values = (spec.series[0]?.values ?? []).map((v) => (v && v > 0 ? v : 0));
  const total = values.reduce((a, b) => a + b, 0);
  const names = spec.labels.map(labelOf);
  const r = Math.max(20, Math.min(f.h / 2 - 4, f.w * 0.26));
  const cx = r + 4, cy = f.h / 2;
  const inner = spec.type === 'donut' ? r * 0.62 : 0;
  const parts: string[] = [];
  const edge = `stroke:${p.ground};stroke-width:1.5`;
  let a = -Math.PI / 2;
  values.forEach((v, i) => {
    if (!v || !total) return;
    const da = (v / total) * Math.PI * 2;
    const tip = `<title>${esc(`${names[i] ?? ''}: ${formatValue(v, spec.format)} (${formatValue(v / total, 'percent')})`)}</title>`;
    const style = `fill:${colour(p, i)};${edge}`;
    if (da >= Math.PI * 2 - 1e-6) {
      parts.push(inner
        ? `<path fill-rule="evenodd" d="M${n2(cx - r)},${n2(cy)}a${n2(r)},${n2(r)} 0 1,0 ${n2(2 * r)},0a${n2(r)},${n2(r)} 0 1,0 ${n2(-2 * r)},0ZM${n2(cx - inner)},${n2(cy)}a${n2(inner)},${n2(inner)} 0 1,1 ${n2(2 * inner)},0a${n2(inner)},${n2(inner)} 0 1,1 ${n2(-2 * inner)},0Z" style="fill:${colour(p, i)}">${tip}</path>`
        : `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r)}" style="fill:${colour(p, i)}">${tip}</circle>`);
    } else {
      const large = da > Math.PI ? 1 : 0;
      const at = (rad: number, ang: number) => `${n2(cx + rad * Math.cos(ang))},${n2(cy + rad * Math.sin(ang))}`;
      let d = `M${at(r, a)}A${n2(r)},${n2(r)} 0 ${large},1 ${at(r, a + da)}`;
      d += inner ? `L${at(inner, a + da)}A${n2(inner)},${n2(inner)} 0 ${large},0 ${at(inner, a)}Z` : `L${n2(cx)},${n2(cy)}Z`;
      parts.push(`<path d="${d}" style="${style}">${tip}</path>`);
    }
    a += da;
  });
  if (inner && total) parts.push(`<text x="${n2(cx)}" y="${n2(cy + 5)}" text-anchor="middle" style="fill:${p.fg};font-size:15px;font-weight:600">${esc(formatValue(total, spec.format, true))}</text>`);
  // the legend beside it: each slice's name and share, the biggest first
  const lx = cx + r + 24;
  const rows = Math.max(1, Math.floor((f.h - 4) / 19));
  const shown = values.map((v, i) => ({ v, i })).filter((x) => x.v > 0).sort((x, y) => y.v - x.v).slice(0, rows);
  const top = cy - (shown.length * 19) / 2;
  shown.forEach(({ v, i }, k) => {
    const y = top + k * 19;
    parts.push(`<rect x="${n2(lx)}" y="${n2(y + 4)}" width="9" height="9" rx="2" style="fill:${colour(p, i)}"/>`
      + `<text x="${n2(lx + 15)}" y="${n2(y + 12.5)}" style="fill:${p.fg}">${esc(clip(names[i] ?? '', Math.max(40, f.w - lx - 64)))}</text>`
      + `<text x="${f.w}" y="${n2(y + 12.5)}" text-anchor="end" style="fill:${p.muted}">${esc(formatValue(v / total, 'percent'))}</text>`);
  });
  return svg(f, parts.join(''));
}

function axes(f: Frame): string {
  const { spec, p } = f;
  const horizontal = spec.type === 'bar' && !!spec.horizontal;
  const stacked = !!spec.stacked && (spec.type === 'bar' || spec.type === 'area');
  const series = spec.series;
  const n = Math.max(spec.labels.length, ...series.map((s) => s.values.length));
  const lg = legend(f, series.map((s) => s.name));
  const parts: string[] = [lg.svg];
  const top = lg.h + 6;
  const bottom = f.h - 22;
  const tip = (i: number, name: string, v: number) => `<title>${esc(`${labelOf(spec.labels[i] ?? '')} · ${name}: ${formatValue(v, spec.format)}`)}</title>`;

  // the values' range (a stack's sums; bars and areas always from zero)
  let lo = Infinity, hi = -Infinity;
  if (stacked) {
    for (let i = 0; i < n; i++) {
      let pos = 0, neg = 0;
      for (const s of series) { const v = s.values[i] ?? 0; if (v >= 0) pos += v; else neg += v; }
      hi = Math.max(hi, pos);
      lo = Math.min(lo, neg);
    }
  } else for (const s of series) for (const v of s.values) if (v !== null && Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (lo === Infinity) { lo = 0; hi = 1; }
  if (spec.type === 'bar' || spec.type === 'area') { lo = Math.min(0, lo); hi = Math.max(0, hi); }
  const ticks = niceTicks(lo, hi);
  const vMin = ticks[0]!, vMax = ticks[ticks.length - 1]!;
  const tickText = ticks.map((t) => formatValue(t, spec.format, true));
  const at = (v: number, a: number, b: number) => a + ((v - vMin) / (vMax - vMin || 1)) * (b - a);

  if (horizontal) {
    const catW = Math.min(f.w * 0.32, Math.max(20, ...spec.labels.map((l) => textW(labelOf(l)))) + 10);
    const left = catW, right = f.w - 10;
    const sx = (v: number) => at(v, left, right);
    ticks.forEach((t, i) => parts.push(`<line x1="${n2(sx(t))}" x2="${n2(sx(t))}" y1="${top}" y2="${bottom}" style="stroke:${p.grid}"/><text x="${n2(sx(t))}" y="${bottom + 15}" text-anchor="middle" style="fill:${p.muted}">${esc(tickText[i]!)}</text>`));
    const band = (bottom - top) / Math.max(1, n);
    const bar = stacked ? band * 0.62 : (band * 0.7) / series.length;
    for (let i = 0; i < n; i++) {
      const y0 = top + i * band;
      parts.push(`<text x="${n2(left - 8)}" y="${n2(y0 + band / 2 + 4)}" text-anchor="end" style="fill:${p.fg}">${esc(clip(labelOf(spec.labels[i] ?? ''), catW - 12))}</text>`);
      let pos = 0, neg = 0;
      series.forEach((s, k) => {
        const v = s.values[i];
        if (v === null || v === undefined) return;
        let a: number, b: number, y: number;
        if (stacked) {
          const base = v >= 0 ? pos : neg;
          a = sx(base); b = sx(base + v);
          if (v >= 0) pos += v; else neg += v;
          y = y0 + (band - bar) / 2;
        } else {
          a = sx(0); b = sx(v);
          y = y0 + band * 0.15 + k * bar;
        }
        parts.push(`<rect x="${n2(Math.min(a, b))}" y="${n2(y)}" width="${n2(Math.max(1, Math.abs(b - a)))}" height="${n2(Math.max(1, bar - 1))}" rx="${bar > 8 ? 2 : 0}" style="fill:${colour(p, k)}">${tip(i, s.name, v)}</rect>`);
      });
    }
    return svg(f, parts.join(''));
  }

  const left = Math.max(...tickText.map(textW)) + 10;
  const right = f.w - 6;
  const sy = (v: number) => at(v, bottom, top);
  ticks.forEach((t, i) => parts.push(`<line x1="${n2(left)}" x2="${n2(right)}" y1="${n2(sy(t))}" y2="${n2(sy(t))}" style="stroke:${p.grid}"/><text x="${n2(left - 8)}" y="${n2(sy(t) + 4)}" text-anchor="end" style="fill:${p.muted}">${esc(tickText[i]!)}</text>`));

  if (spec.type === 'scatter') {
    const xs = spec.labels.map((l) => (typeof l === 'number' ? l : Number(l)));
    const finite = xs.filter(Number.isFinite);
    const xTicks = finite.length ? niceTicks(Math.min(...finite), Math.max(...finite)) : [0, 1];
    const xMin = xTicks[0]!, xMax = xTicks[xTicks.length - 1]!;
    const sx = (v: number) => left + 6 + ((v - xMin) / (xMax - xMin || 1)) * (right - left - 12);
    xTicks.forEach((t) => parts.push(`<text x="${n2(sx(t))}" y="${bottom + 15}" text-anchor="middle" style="fill:${p.muted}">${esc(formatValue(t, undefined, true))}</text>`));
    series.forEach((s, k) => s.values.forEach((v, i) => {
      const x = xs[i];
      if (v === null || x === undefined || !Number.isFinite(x)) return;
      parts.push(`<circle cx="${n2(sx(x))}" cy="${n2(sy(v))}" r="3.5" style="fill:${colour(p, k)};fill-opacity:.8"><title>${esc(`${s.name}: ${formatValue(x)}, ${formatValue(v, spec.format)}`)}</title></circle>`);
    }));
    return svg(f, parts.join(''));
  }

  // the categories along the bottom: every label that fits
  const band = (right - left) / Math.max(1, n);
  const widest = Math.max(10, ...spec.labels.map((l) => textW(labelOf(l))));
  const every = Math.max(1, Math.ceil((Math.min(widest, 120) + 10) / band));
  const cx = (i: number) => left + band * (i + 0.5);
  for (let i = 0; i < n; i++) {
    if ((n - 1 - i) % every) continue;
    parts.push(`<text x="${n2(cx(i))}" y="${bottom + 15}" text-anchor="middle" style="fill:${p.muted}">${esc(clip(labelOf(spec.labels[i] ?? ''), band * every - 6))}</text>`);
  }

  if (spec.type === 'bar') {
    const bar = stacked ? band * 0.62 : (band * 0.72) / series.length;
    for (let i = 0; i < n; i++) {
      let pos = 0, neg = 0;
      series.forEach((s, k) => {
        const v = s.values[i];
        if (v === null || v === undefined) return;
        let a: number, b: number, x: number;
        if (stacked) {
          const base = v >= 0 ? pos : neg;
          a = sy(base); b = sy(base + v);
          if (v >= 0) pos += v; else neg += v;
          x = left + band * i + (band - bar) / 2;
        } else {
          a = sy(0); b = sy(v);
          x = left + band * i + band * 0.14 + k * bar;
        }
        const w = Math.max(1, bar - (series.length > 1 && !stacked ? 1 : 0));
        parts.push(`<rect x="${n2(x)}" y="${n2(Math.min(a, b))}" width="${n2(w)}" height="${n2(Math.max(1, Math.abs(b - a)))}" rx="${w > 8 ? 2 : 0}" style="fill:${colour(p, k)}">${tip(i, s.name, v)}</rect>`);
      });
    }
    return svg(f, parts.join(''));
  }

  // lines and areas: a path per series, broken where a value is missing; a stacked area sits on the ones below it
  const floor = sy(Math.max(vMin, Math.min(0, vMax)));
  const base = new Array<number>(n).fill(0);
  series.forEach((s, k) => {
    const pts: { i: number; v: number; b: number }[] = [];
    for (let i = 0; i < n; i++) {
      const v = s.values[i];
      if (v === null || v === undefined || !Number.isFinite(v)) { pts.push({ i, v: NaN, b: 0 }); continue; }
      const b = stacked ? base[i]! : 0;
      pts.push({ i, v: b + v, b });
      if (stacked) base[i] = b + v;
    }
    const runs: (typeof pts)[] = [];
    let cur: typeof pts = [];
    for (const pt of pts) {
      if (Number.isNaN(pt.v)) { if (cur.length) runs.push(cur); cur = []; } else cur.push(pt);
    }
    if (cur.length) runs.push(cur);
    for (const run of runs) {
      const line = run.map((pt, j) => `${j ? 'L' : 'M'}${n2(cx(pt.i))},${n2(sy(pt.v))}`).join('');
      if (spec.type === 'area') {
        const back = [...run].reverse().map((pt) => `L${n2(cx(pt.i))},${n2(stacked ? sy(pt.b) : floor)}`).join('');
        parts.push(`<path d="${line}${back}Z" style="fill:${colour(p, k)};fill-opacity:.18"/>`);
      }
      parts.push(`<path d="${line}" style="fill:none;stroke:${colour(p, k)};stroke-width:2;stroke-linejoin:round;stroke-linecap:round"/>`);
    }
    if (n <= 40) for (const pt of pts) {
      if (Number.isNaN(pt.v)) continue;
      parts.push(`<circle cx="${n2(cx(pt.i))}" cy="${n2(sy(pt.v))}" r="${n <= 16 ? 3 : 2}" style="fill:${colour(p, k)}">${tip(pt.i, s.name, pt.v - pt.b)}</circle>`);
    }
  });
  return svg(f, parts.join(''));
}
