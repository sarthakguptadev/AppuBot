import { useLayoutEffect, useRef } from 'react';
import { elapsedText } from '@appubot/chat-core';
import { tickWhileVisible } from '../../lib/tickWhileVisible';

/**
 * How long something has been going ("12s", "1m 4s"), counting up once a second. It rewrites its own text rather than
 * re-rendering, and stops counting while the window is hidden.
 */
export function LiveElapsed({ since, className }: { since: number; className?: string }) {
  const label = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const show = () => {
      if (label.current) label.current.textContent = elapsedText(Date.now() - since);
    };
    show();
    return tickWhileVisible(show, 1_000);
  }, [since]);
  return <span ref={label} className={className}>{elapsedText(Date.now() - since)}</span>;
}
