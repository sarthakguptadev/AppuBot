import { cn } from './cn';
import { t } from '../../lib/i18n';

/**
 * Loading: a faint ring with a quarter of it drawn solid, turning. It turns in 26 steps a lap (index.css
 * `--animate-spin-stepped`) so what lies under it isn't repainted every frame, and stands still under Reduce motion.
 */
export function Spinner({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <svg
      role="status"
      aria-label={t('ui.loading')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      className={cn('shrink-0 animate-spin-stepped motion-reduce:animate-none', className)}
    >
      <circle cx={12} cy={12} r={9} strokeOpacity={0.22} />
      <circle cx={12} cy={12} r={9} pathLength={100} strokeDasharray="25 75" strokeLinecap="round" transform="rotate(-90 12 12)" />
    </svg>
  );
}
