/**
 * What a bot is up to, on its avatar's bottom corner at the start (the chief's badge has the one at the end): three
 * dots that light up in turn while it works, one amber dot while it waits on the user. `WorkingDots` alone is also
 * the "working" mark at the end of a row.
 */
import { cn } from './cn';

export function WorkingDots({ size = 4, className }: { size?: number; className?: string }) {
  return (
    <span aria-hidden className={cn('ab-working-dots inline-flex shrink-0 items-center', className)} style={{ gap: Math.max(1, size * 0.35) }}>
      {[0, 1, 2].map((i) => <i key={i} className="rounded-full bg-current" style={{ width: size, height: size, animationDelay: `${i * 0.18}s` }} />)}
    </span>
  );
}

export function PresenceDot({ presence, avatar }: { presence: 'working' | 'needs-you'; avatar: number }) {
  const dot = Math.max(7, Math.round(avatar * 0.24));
  const ring = 'absolute -start-px -bottom-px rounded-full ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';
  if (presence === 'needs-you') return <span data-presence="needs-you" className={cn(ring, 'bg-attention')} style={{ width: dot, height: dot }} />;
  const one = Math.max(2.5, Math.round(dot * 0.36 * 2) / 2);
  return (
    <span data-presence="working" className={cn(ring, 'grid place-items-center bg-[var(--ab-popover)] text-fg')} style={{ height: Math.max(8, dot), paddingInline: Math.max(2, one * 0.7) }}>
      <WorkingDots size={one} />
    </span>
  );
}
