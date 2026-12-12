import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../../components/ui';
import { radioTarget } from '../../components/ui/menuKeys';

/**
 * The Breakdown's tabs: a rounded track (radius 8, 3px inside) whose raised chip (radius 6) slides under the chosen
 * tab over 200ms; arrow keys move between tabs. Reduced motion moves the chip at once.
 */
export function BreakdownTabs<T extends string>({ value, onChange, options, label }: {
  value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string;
}) {
  const group = useRef<HTMLDivElement>(null);
  const [chip, setChip] = useState<{ left: number; width: number; slide: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = group.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector<HTMLElement>('[aria-checked="true"]');
      if (on) setChip((c) => ({ left: on.offsetLeft, width: on.offsetWidth, slide: !!c && c.left !== on.offsetLeft }));
    };
    place();
    const ro = new ResizeObserver(() => { const on = el.querySelector<HTMLElement>('[aria-checked="true"]'); if (on) setChip({ left: on.offsetLeft, width: on.offsetWidth, slide: false }); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, options.length]);
  const onKey = (e: KeyboardEvent) => {
    const at = options.findIndex((o) => o.value === value);
    const next = radioTarget(e.key, at, options.length);
    const target = next === null ? undefined : options[next];
    if (!target) return;
    e.preventDefault();
    onChange(target.value);
    group.current?.querySelectorAll('button')[next!]?.focus();
  };
  return (
    <div
      ref={group}
      role="radiogroup"
      aria-label={label}
      onKeyDown={onKey}
      className="squircle no-drag relative flex w-full gap-[3px] rounded-[8px] bg-[var(--u-panel)] p-[3px] shadow-[inset_0_0_0_1px_var(--u-hairline)] sm:inline-flex sm:w-auto"
    >
      {chip ? (
        <span
          aria-hidden
          className={cn('squircle absolute inset-y-[3px] rounded-[6px] bg-[var(--u-chip-on)] shadow-[0_0_0_1px_var(--u-hairline),0_1px_2px_rgba(0,0,0,.06)]', chip.slide && 'transition-[left,width] duration-[200ms] ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none')}
          style={{ left: chip.left, width: chip.width }}
        />
      ) : null}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cn('squircle relative h-[26px] flex-1 rounded-[6px] px-3 text-[14px] font-medium whitespace-nowrap outline-none transition-colors duration-[120ms] focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--u-fg)_45%,transparent)] disabled:opacity-[.42] motion-reduce:transition-none sm:flex-none', on ? 'text-[var(--u-fg)]' : 'text-[var(--u-muted)] hover:text-[var(--u-fg)]')}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
