// The web app's loading blocks as React sees them (web.html's `#start`, web/startScreen.ts): when they leave, what is
// said over them, and the same blocks where a part of the app is still being read.
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useHeldFor } from '../../lib/connectionQuiet';
import { endStart, startBeat, startPageRead, startShape, startShown } from '../../web/startScreen';

/** loading for this long says so over the blocks */
const SLOW_MS = 8000;

/** What opens is drawn (`page`: a page in the chat's place): put beside it, the blocks fade off it (off the web, nothing). */
export function StartDone({ page }: { page?: string | null }): null {
  useLayoutEffect(() => endStart(page), [page]);
  return null;
}

/** A page's first read is `done`: its blocks, still up when it is what the app opened on, fade off it. */
export function useStartRead(page: 'dashboard' | 'library' | 'planning' | 'workflows' | 'marketplace', done: boolean): void {
  useLayoutEffect(() => { if (done) startPageRead(page); }, [page, done]);
}

/** A card with words over the blocks. */
export function StartWords({ children }: { children: ReactNode }) {
  return (
    <div className="pointer-events-none fixed inset-0 z-[91] flex items-center justify-center p-6">
      <div className="ab-pop pointer-events-auto flex max-w-[420px] flex-col items-center gap-4 rounded-[20px] border border-[var(--ab-hairline)] bg-content px-8 py-6 text-center">{children}</div>
    </div>
  );
}

/** Words for a load that takes long, while the blocks are up. */
export function StartSlow() {
  const t = useT();
  const [left] = useState(() => Math.max(0, SLOW_MS - performance.now()));
  const slow = useHeldFor(true, left);
  return slow && startShown() ? <StartWords><p role="status" className="text-copy text-muted">{t('cloud.pane.moment')}</p></StartWords> : null;
}

/** The loading blocks of one part of the app, in step with the page's first ones; `fallback` where there are none (off the web). */
export function StartShape({ of, fallback }: { of: 'chat' | 'dashboard'; fallback: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const blocks = startShape(of);
  useLayoutEffect(() => { for (const a of ref.current?.getAnimations?.() ?? []) a.startTime = startBeat(); }, []);
  if (!blocks) return <>{fallback}</>;
  return (
    <div role="status" aria-label={t('ui.loading')} className="pointer-events-none absolute inset-0">
      <div ref={ref} aria-hidden className={`sk sk-on sk-${of}`} dangerouslySetInnerHTML={{ __html: blocks }} />
    </div>
  );
}
