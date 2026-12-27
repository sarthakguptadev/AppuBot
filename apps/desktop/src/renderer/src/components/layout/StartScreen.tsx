// The web app's loading screen as React sees it (web.html's `#start`, web/startScreen.ts): when the logo leaves, and what
// is said under it.
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { useHeldFor } from '../../lib/connectionQuiet';
import { endStart, startShown } from '../../web/startScreen';

/** loading for this long says so under the logo */
const SLOW_MS = 8000;

/** What opens is drawn: put beside it, the logo leaves it (off the web, nothing). */
export function StartDone(): null {
  useLayoutEffect(endStart, []);
  return null;
}

/** Words under the logo. */
export function StartWords({ children }: { children: ReactNode }) {
  return <div className="ab-pop pointer-events-none fixed inset-x-0 top-[calc(50%+63px)] z-[91] flex flex-col items-center gap-4 px-6 text-center *:pointer-events-auto *:max-w-[420px]">{children}</div>;
}

/** Words for a load that takes long, while the logo is up. */
export function StartSlow() {
  const t = useT();
  const [left] = useState(() => Math.max(0, SLOW_MS - performance.now()));
  const slow = useHeldFor(true, left);
  return slow && startShown() ? <StartWords><p role="status" className="text-copy text-muted">{t('cloud.pane.moment')}</p></StartWords> : null;
}
