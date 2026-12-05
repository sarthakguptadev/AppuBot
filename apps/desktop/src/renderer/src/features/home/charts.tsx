// Home's charts, each a DitherCanvas over the shapes in dither.ts. Bars carry a hit area each, with the value as its
// tooltip, so a chart is read by pointing and opened by clicking.
import { useState, type ReactNode } from 'react';
import { cn } from '../../components/ui';
import { DitherCanvas, type Inks } from './DitherCanvas';
import { areaSampler, barsSampler, ringSampler, shareInk, shareSampler } from './dither';

/** One bar per value, the picked one in orange; each bar a button with its tip. */
export function DitherBars({ values, tips, picked, onPick, height = 140, className }: {
  values: readonly number[];
  tips: readonly string[];
  picked: number;
  onPick?: (i: number) => void;
  height?: number;
  className?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = hover ?? picked;
  return (
    <div className={cn('relative', className)} style={{ height }} onPointerLeave={() => setHover(null)}>
      <DitherCanvas className="absolute inset-0" deps={[values, shown]} sampler={(width, h, grow) => barsSampler({ width, height: h, values, picked: shown, grow })} />
      <div className="absolute inset-0 flex">
        {values.map((_, i) => (
          <button key={i} type="button" data-tip={tips[i]} aria-label={tips[i]} onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} onClick={onPick ? () => onPick(i) : undefined} className="home-hit h-full min-w-0 flex-1" />
        ))}
      </div>
    </div>
  );
}

/** An area under a curve in orange (or the page's ink), drawn in from the left. */
export function DitherArea({ values, height, line = 2, inkIndex = 0, className, inks }: { values: readonly number[]; height: number; line?: number; inkIndex?: number; className?: string; inks?: Inks }) {
  return <DitherCanvas className={className} style={{ height }} inks={inks} deps={[values, line, inkIndex]} sampler={(width, h, grow) => areaSampler({ width, height: h, values, line, grow, inkIndex })} />;
}

/** A small area for a tile or a row: its shape only. */
export function DitherSpark({ values, height = 28, inkIndex = 0, className }: { values: readonly number[]; height?: number; inkIndex?: number; className?: string }) {
  return values.some((v) => v > 0)
    ? <DitherArea values={values} height={height} line={2} inkIndex={inkIndex} className={className} />
    : <DitherCanvas className={className} style={{ height }} deps={[values.length]} sampler={(_w, h) => (_x, y) => (y >= h - 2 ? 1 + 0.2 : -1)} />;
}

/** A ring filled to `value` (0..1), with what goes in its middle. */
export function DitherRing({ value, size = 64, band = 8, tone = 'ok', children }: { value: number; size?: number; band?: number; tone?: 'ok' | 'low' | 'out'; children?: ReactNode }) {
  const extra = tone === 'ok' ? undefined : [{ css: tone === 'low' ? '#E5A000' : '#E5484D', alpha: 1 }];
  return (
    <div className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }}>
      <DitherCanvas className="absolute inset-0" inks={extra ? { extra } : undefined} deps={[value, size, band, tone]} sampler={(w, _h, grow) => ringSampler({ size: w, band, value, grow, inkIndex: tone === 'ok' ? 0 : 2 })} />
      <div className="relative text-center">{children}</div>
    </div>
  );
}

/** One bar split by share: the first part orange, each next one lighter. */
export function ShareBar({ shares, height = 10, className }: { shares: readonly number[]; height?: number; className?: string }) {
  return <DitherCanvas className={className} style={{ height }} deps={[shares]} sampler={(w, h, grow) => shareSampler(w, h, shares, grow)} />;
}

/** The legend's swatch for a share bar's part: the same dots, small. */
export function ShareSwatch({ index }: { index: number }) {
  return <DitherCanvas className="size-2 shrink-0" deps={[index]} sampler={() => () => shareInk(index)} />;
}
