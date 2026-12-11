/**
 * A board row's mark, 14px in a 16px column: a dashed ring not started yet, a turning arc at work, a ring with a dot
 * while it needs the person, a filled disc with a check, a cross or a square once it ended.
 */
import type { BoardStatus } from './board';
import { cn } from '../../components/ui';

const RING = 'color-mix(in srgb, var(--ab-fg) 38%, transparent)';

export function TaskGlyph({ status, className }: { status: BoardStatus; className?: string }) {
  const body = (() => {
    switch (status) {
      case 'queued':
        return <circle cx="7" cy="7" r="5.75" fill="none" stroke={RING} strokeWidth="1.5" strokeDasharray="2.2 2.3" strokeLinecap="round" />;
      case 'working': case 'blocked':
        return (
          <g className="animate-spin-stepped origin-center motion-reduce:animate-none">
            <circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="1.5" />
            <path d="M12.75 7A5.75 5.75 0 0 0 7 1.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </g>
        );
      case 'approval': case 'waiting':
        return (
          <>
            <circle cx="7" cy="7" r="5.75" fill="none" stroke="var(--ab-accent)" strokeWidth="1.5" />
            <circle cx="7" cy="7" r="2.25" fill="var(--ab-accent)" />
          </>
        );
      case 'done':
        return (
          <>
            <circle cx="7" cy="7" r="6.5" fill={RING} />
            <path d="M4.4 7.2 6.2 9 9.7 5.2" fill="none" stroke="var(--page-canvas, var(--ab-bg))" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </>
        );
      case 'failed':
        return (
          <>
            <circle cx="7" cy="7" r="6.5" fill="var(--ab-danger)" />
            <path d="M5 5l4 4M9 5 5 9" fill="none" stroke="var(--page-canvas, var(--ab-bg))" strokeWidth="1.5" strokeLinecap="round" />
          </>
        );
      case 'stopped':
        return (
          <>
            <circle cx="7" cy="7" r="6.5" fill={RING} />
            <rect x="5" y="5" width="4" height="4" rx="1" fill="var(--page-canvas, var(--ab-bg))" />
          </>
        );
    }
  })();
  return (
    <span aria-hidden className={cn('flex w-4 shrink-0 justify-center text-fg-2', className)}>
      <svg width="14" height="14" viewBox="0 0 14 14" data-task-glyph={status}>{body}</svg>
    </span>
  );
}
