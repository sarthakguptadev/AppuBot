import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '../../components/ui';
import { radioTarget } from '../../components/ui/menuKeys';

/**
 * The Breakdown's tabs: a rounded track (radius 8, 3px inside) whose raised chip (radius 6) slides under the chosen
 * tab over 250ms; arrow keys move between tabs. Reduced motion moves the chip at once.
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
      className="squircle no-drag relative flex w-full gap-[3px] rounded-[8px] bg-surface-2 p-[3px] shadow-[inset_0_0_0_1px_var(--ab-hairline)] sm:inline-flex sm:w-auto"
    >
      {chip ? (
        <span
          aria-hidden
          className={cn('squircle absolute inset-y-[3px] rounded-[6px] bg-surface shadow-lift dark:bg-[rgba(255,255,255,.12)]', chip.slide && 'transition-[left,width] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none')}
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
            className={cn('squircle relative h-7 flex-1 rounded-[6px] px-3 text-copy font-medium whitespace-nowrap outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] disabled:opacity-[.42] sm:flex-none', on ? 'text-fg' : 'text-muted hover:text-fg')}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
