import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';

export interface FilterChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  /** the chosen one: filled with the text's colour, its words in the page's */
  on?: boolean;
  label: string;
  count?: number;
  /** a mark after the words (More's arrow) */
  end?: ReactNode;
}

/** One choice in a page's row of filters, the same on every page that has one (the Marketplace, the Library). */
export const FilterChip = forwardRef<HTMLButtonElement, FilterChipProps>(function FilterChip({ on, label, count, end, className, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'filter-chip ab-press ab-pill squircle no-drag relative inline-flex h-control-sm shrink-0 items-center justify-center gap-beside rounded-control-sm px-pad-sm text-copy tracking-ui whitespace-nowrap select-none',
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color-mix(in_srgb,currentColor_50%,transparent)]',
        on ? 'bg-fg text-inverse' : 'bg-surface-2 text-fg-2 hover:bg-surface-3 hover:text-fg aria-expanded:bg-surface-3 aria-expanded:text-fg',
        className,
      )}
      {...rest}
    >
      {label}
      {count === undefined ? null : <span className="tabular-nums opacity-60">{count}</span>}
      {end}
    </button>
  );
});
