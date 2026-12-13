import type { CSSProperties, SyntheticEvent } from 'react';
import { cn } from '../../components/ui';

/** The knob is 16px across, so its centre runs from 8px in at one end to 8px in at the other. */
const KNOB = 16;

/**
 * How the slider looks, painted on a native range input's track and knob: a 4px line, ink up to the knob and a faint
 * tint after it; a white 16px knob with a hairline edge and a soft shadow that grows a little under the pointer and
 * more while held; the focus ring round the knob.
 */
const LOOK = [
  'group/slider no-drag h-5 w-44 cursor-pointer appearance-none bg-transparent outline-none disabled:cursor-not-allowed disabled:opacity-50',
  '[&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full',
  '[&::-webkit-slider-runnable-track]:bg-[linear-gradient(to_right,var(--ab-fg-2)_var(--fill),color-mix(in_srgb,var(--ab-fg)_12%,transparent)_var(--fill))]',
  '[&::-webkit-slider-thumb]:-mt-1.5 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white',
  '[&::-webkit-slider-thumb]:shadow-[0_0_0_0.5px_rgba(0,0,0,0.18),0_1px_3px_rgba(0,0,0,0.22)]',
  '[&::-webkit-slider-thumb]:transition-[scale,box-shadow] [&::-webkit-slider-thumb]:duration-150 [&::-webkit-slider-thumb]:ease-out',
  'hover:[&::-webkit-slider-thumb]:scale-110 active:[&::-webkit-slider-thumb]:scale-125',
  'active:[&::-webkit-slider-thumb]:shadow-[0_0_0_0.5px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.28)]',
  'focus-visible:[&::-webkit-slider-thumb]:shadow-[0_0_0_0.5px_rgba(0,0,0,0.18),0_0_0_3px_var(--ab-ring)]',
].join(' ');

interface SliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  /** every move, to show it */
  onChange: (value: number) => void;
  /** once let go (the pointer lifted, a key released), to save it */
  onCommit?: (value: number) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}

/** A setting's slider. Under the look it is a plain range input, so the keyboard and screen readers work as usual. */
export function Slider({ value, min, max, step = 1, onChange, onCommit, label, disabled, className }: SliderProps) {
  const share = max > min ? (value - min) / (max - min) : 0;
  const fill = { '--fill': `calc(${KNOB / 2}px + (100% - ${KNOB}px) * ${share})` } as CSSProperties;
  const settle = (e: SyntheticEvent<HTMLInputElement>) => onCommit?.(e.currentTarget.valueAsNumber);
  return (
    <input
      type="range"
      aria-label={label}
      {...{ min, max, step, value, disabled }}
      onChange={(e) => onChange(e.currentTarget.valueAsNumber)}
      onPointerUp={settle}
      onKeyUp={settle}
      style={fill}
      className={cn(LOOK, className)}
    />
  );
}
