import type { LucideIcon } from './icons';
import { cn } from './cn';

export interface TabItem<T extends string> { id: T; label: string; icon?: LucideIcon; badge?: number }

/** The track a row of segments sits on, and one segment: Settings' `SettingsSegmented` and the Apps and Vault filters. */
export const SEGMENT_TRACK = 'ab-pill squircle no-drag inline-flex items-center gap-0.5 rounded-[11px] bg-surface-2 p-[3px]';
/** `SettingsSegmented`'s track: a rounded rectangle whatever the button shape, its segments 7px inside 3px of padding (concentric) */
export const SEGMENT_TRACK_RECT = 'squircle no-drag inline-flex items-center gap-0.5 rounded-[10px] bg-surface-2 p-[3px]';
const SEGMENT_BODY =
  'squircle relative inline-flex items-center justify-center gap-1.5 font-semibold tracking-ui whitespace-nowrap ' +
  // keyboard focus: a quiet ring inside the segment instead of the global offset outline
  'focus-visible:outline-none focus-visible:shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_35%,transparent)]';
export const SEGMENT = `ab-pill rounded-control-sm ${SEGMENT_BODY}`;
export const SEGMENT_RECT = `rounded-[7px] ${SEGMENT_BODY}`;
export const SEGMENT_SIZE = { sm: 'h-6 px-2.5 text-note', md: 'h-7 px-3 text-ui' } as const;

/**
 * The chosen segment's chip, in place: picking another moves it there at once (nothing slides).
 * `raised`: a lifted chip on a track; else a flat fill, for a row with no track. `rect`: on `SEGMENT_TRACK_RECT`.
 */
export function SegmentChip({ raised = true, rect = false }: { raised?: boolean; rect?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('squircle absolute inset-0', rect ? 'rounded-[7px]' : 'ab-pill rounded-control-sm', raised ? 'bg-surface shadow-lift dark:bg-[rgba(255,255,255,.12)]' : 'bg-surface-2')}
    />
  );
}
