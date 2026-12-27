import type { LucideIcon } from './icons';
import { cn } from './cn';

export interface TabItem<T extends string> { id: T; label: string; icon?: LucideIcon; badge?: number }

/** The track a row of segments sits on, and one segment: Settings' `SettingsSegmented` and the Apps and Vault filters. */
export const SEGMENT_TRACK = 'ab-pill squircle no-drag inline-flex items-center gap-0.5 rounded-[11px] bg-surface-2 p-[3px]';
/** A chart's track: a rounded rectangle whatever the button shape, its segments 7px inside 3px of padding (concentric) */
export const SEGMENT_TRACK_RECT = 'squircle no-drag inline-flex items-center gap-0.5 rounded-[10px] bg-surface-2 p-[3px]';
const SEGMENT_BODY =
  'squircle relative inline-flex items-center justify-center gap-beside font-medium tracking-ui whitespace-nowrap ' +
  // keyboard focus: a quiet ring inside the segment instead of the global offset outline
  'focus-visible:outline-none';
export const SEGMENT = `ab-pill rounded-control-sm ${SEGMENT_BODY}`;
export const SEGMENT_RECT = `rounded-[7px] ${SEGMENT_BODY}`;
/** Each with its track's 3px of padding makes a control's height: `sm` a page header's, `md` and `form` a field's (`form` its text too). */
export const SEGMENT_SIZE = { sm: 'h-[calc(var(--spacing-control-sm)-6px)] px-pad-sm text-ui', md: 'h-[calc(var(--spacing-control-lg)-6px)] px-pad text-ui', form: 'h-[calc(var(--spacing-control-lg)-6px)] px-1 text-copy font-normal' } as const;

/**
 * The chosen segment's chip, in place: picking another moves it there at once (nothing slides).
 * `raised`: a lifted chip on a track; else a flat fill, for a row with no track. `rect`: on `SEGMENT_TRACK_RECT`.
 */
export function SegmentChip({ raised = true, rect = false, className }: { raised?: boolean; rect?: boolean; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('squircle absolute inset-0', rect ? 'rounded-[7px]' : 'ab-pill rounded-control-sm', raised ? 'bg-surface shadow-lift dark:bg-[rgba(255,255,255,.12)]' : 'bg-surface-2', className)}
    />
  );
}
