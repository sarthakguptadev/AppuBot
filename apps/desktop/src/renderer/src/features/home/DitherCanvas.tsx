// A canvas of 1-bit dots for Home's charts (the shapes in dither.ts): one pixel per dot, written as whole RGBA words and
// scaled up with no smoothing onto a backing store the size of the box in device pixels, the box itself nudged onto the
// device grid. So at 125% and 150% every dot is the same crisp square. A short draw-in on first show (none under
// Reduce motion), then nothing runs until the data, the size or the theme changes.
import { useEffect, useRef, type CSSProperties } from 'react';
import { useReducedMotion } from 'motion/react';
import { usePaintedPalette } from '../../lib/appearance';
import { useIsDark } from '../../lib/theme';
import { cn } from '../../components/ui';
import { ORANGE, dotCell, dotOn, snapOffset, type Sample } from './dither';

/** how long the first draw-in takes */
const DRAW_IN_MS = 520;

/** a CSS colour as one little-endian RGBA word at `alpha` */
function packColour(css: string, alpha: number): number {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const c = probe.getContext('2d');
  if (!c) return 0;
  c.fillStyle = '#888';
  c.fillStyle = css;
  c.fillRect(0, 0, 1, 1);
  const [r = 136, g = 136, b = 136] = c.getImageData(0, 0, 1, 1).data;
  return ((Math.round(alpha * 255) << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** The inks a chart draws in: 0 the orange, 1 the page's own ink, then any it adds (a warning tone). */
export interface Inks { orange?: number; fg?: number; extra?: readonly { css: string; alpha: number }[] }

/**
 * `sampler` makes the shape for a size and a draw-in (0..1): what each spot holds, in CSS px from the top left.
 * `deps` is what the shape is made of: a change redraws it at once (the draw-in plays only once).
 */
export function DitherCanvas({ sampler, deps, inks, className, style, label }: {
  sampler: (width: number, height: number, grow: number) => (x: number, y: number) => Sample;
  deps: readonly unknown[];
  inks?: Inks;
  className?: string;
  style?: CSSProperties;
  /** for screen readers, what the picture says */
  label?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduce = !!useReducedMotion();
  const dark = useIsDark();
  const painted = usePaintedPalette();
  const make = useRef(sampler);
  make.current = sampler;
  const grown = useRef(reduce);
  const key = JSON.stringify(deps);

  useEffect(() => {
    const el = box.current;
    const cv = canvas.current;
    const ctx = cv?.getContext('2d');
    if (!el || !cv || !ctx) return;
    const css = getComputedStyle(document.documentElement);
    const fg = css.getPropertyValue('--ab-fg').trim() || (dark ? '#fff' : '#111');
    const words = [packColour(ORANGE, inks?.orange ?? 1), packColour(fg, inks?.fg ?? (dark ? 0.5 : 0.42)), ...(inks?.extra ?? []).map((x) => packColour(x.css, x.alpha))];
    let frame = 0;
    let start = 0;
    let device: { w: number; h: number } | null = null;

    const draw = (grow: number) => {
      const rect = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      // the box in device pixels as the compositor has it, when it agrees with the box and the scale (an emulated scale may not)
      const fit = (d: number | undefined, css: number) => (d !== undefined && Math.abs(d - css * dpr) <= 1 ? d : Math.round(css * dpr));
      const w = fit(device?.w, rect.width);
      const h = fit(device?.h, rect.height);
      if (w < 1 || h < 1) return;
      const cell = dotCell(dpr);
      const cols = Math.ceil(w / cell);
      const rows = Math.ceil(h / cell);
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      cv.style.width = `${w / dpr}px`;
      cv.style.height = `${h / dpr}px`;
      cv.style.transform = `translate(${snapOffset(rect.left, dpr)}px, ${snapOffset(rect.top, dpr)}px)`;
      const image = new ImageData(cols, rows);
      const px = new Uint32Array(image.data.buffer);
      const sample = make.current(rect.width, rect.height, grow);
      const step = cell / dpr;
      for (let row = 0; row < rows; row++) {
        const y = (row + 0.5) * step;
        for (let col = 0; col < cols; col++) {
          const s = sample((col + 0.5) * step, y);
          if (s >= 0 && dotOn(s, col, row)) px[row * cols + col] = words[Math.floor(s)] ?? 0;
        }
      }
      const grid = document.createElement('canvas');
      grid.width = cols;
      grid.height = rows;
      grid.getContext('2d')?.putImageData(image, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(grid, 0, 0, cols * cell, rows * cell);
    };

    const tick = (t: number) => {
      if (!start) start = t;
      const p = Math.min(1, (t - start) / DRAW_IN_MS);
      draw(1 - (1 - p) ** 3);
      if (p < 1) frame = requestAnimationFrame(tick);
      else grown.current = true;
    };
    const paint = () => {
      cancelAnimationFrame(frame);
      if (grown.current || reduce) { grown.current = true; draw(1); } else frame = requestAnimationFrame(tick);
    };

    const ro = new ResizeObserver((entries) => {
      const d = entries[0]?.devicePixelContentBoxSize?.[0];
      device = d ? { w: d.inlineSize, h: d.blockSize } : null;
      paint();
    });
    try { ro.observe(el, { box: 'device-pixel-content-box' }); } catch { ro.observe(el); }
    // a move to a screen of another scale
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    const rescale = () => { device = null; paint(); };
    mq.addEventListener('change', rescale);
    return () => { cancelAnimationFrame(frame); ro.disconnect(); mq.removeEventListener('change', rescale); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dark, painted, reduce]);

  return (
    <div ref={box} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className={cn('relative overflow-hidden', className)} style={style}>
      <canvas ref={canvas} className="pointer-events-none absolute left-0 top-0 block [image-rendering:pixelated]" />
    </div>
  );
}
