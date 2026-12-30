import { cn } from './cn';
import { t } from '../../lib/i18n';

const BAR = 'shrink-0 bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)]';

/** a chat's bubbles while its messages are read: whose side, how wide (%) and how tall */
const BUBBLES: readonly (readonly ['start' | 'end', number, number])[] = [['start', 46, 56], ['end', 24, 34], ['start', 56, 96], ['end', 32, 34], ['start', 38, 56]];

/** Grey bubbles over a chat's foot, where its newest messages will be. */
export function ChatSkeleton({ className }: { className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className={cn('ab-skeleton pointer-events-none flex flex-col gap-3.5', className)}>
      {BUBBLES.map(([side, w, h], i) => <span key={i} className={cn(BAR, 'squircle rounded-[16px]', side === 'end' && 'self-end')} style={{ width: `${w}%`, height: h }} />)}
    </div>
  );
}

/**
 * Grey rows where a list or a page will be, while its first read is on its way: never a word about loading or an
 * error. They show only once the read takes a moment (`.ab-skeleton`), so a quick answer goes straight from nothing
 * to what was read. `rows` are the lines' widths (%); `icon` puts a square before each, as list rows have.
 */
export function Skeleton({ rows = [64, 48, 56, 40], icon = true, className }: { rows?: number[]; icon?: boolean; className?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className={cn('ab-skeleton flex flex-col gap-1', className)}>
      {rows.map((w, i) => (
        <div key={i} className="flex h-9 items-center gap-2.5 px-2">
          {icon ? <span className={cn(BAR, 'size-7 rounded-[8px]')} /> : null}
          <span className={cn(BAR, 'h-2.5 rounded-full')} style={{ width: `${w}%` }} />
        </div>
      ))}
    </div>
  );
}
