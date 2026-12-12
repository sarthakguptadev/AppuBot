import { useEffect, useRef } from 'react';
import { cn } from './cn';
import { t } from '../../lib/i18n';
import { addOrb, orbsSupported, removeOrb, setOrb, type Orb, type OrbState } from './orbEngine';

export type { OrbState } from './orbEngine';

/**
 * A bot's or a run's state as a small living light: working, waiting on you, done, stopped. Its glow spills past its
 * box without taking room. Decorative, as the words beside it say the state; `loading` makes it a loader on its own
 * that says so to screen readers.
 */
export function StatusOrb({ state, size = 14, loading, className }: { state: OrbState; size?: number; loading?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const orb = useRef<Orb | null>(null);
  const latest = useRef({ state, size });
  latest.current = { state, size };
  const live = orbsSupported();
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !live) return;
    const o = addOrb(cv, latest.current.state, latest.current.size);
    orb.current = o;
    return () => { removeOrb(o); orb.current = null; };
  }, [live]);
  useEffect(() => { if (orb.current) setOrb(orb.current, state, size); }, [state, size]);
  return (
    <span {...(loading ? { role: 'status', 'aria-label': t('ui.loading') } : { 'aria-hidden': true })} data-orb={state} className={cn('relative inline-block shrink-0', className)} style={{ width: size, height: size }}>
      {live ? <canvas ref={canvas} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" /> : null}
    </span>
  );
}
