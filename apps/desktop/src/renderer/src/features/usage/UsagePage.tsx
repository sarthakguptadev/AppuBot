import { useEffect } from 'react';
import { PageStrip } from '../../components/layout/PageHeader';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { UsageSection } from '../settings/sections/Usage';

/** how long a link's group is looked for while the page's numbers come */
const TARGET_WAIT_MS = 3_000;

/**
 * Usage, in the chat's place (a rail page): each agent's plan limits, then what the agents used and cost, by day, model,
 * agent and bot, then the year of activity. Settings › Usage opens it (`ui.openSettings('usage', anchor)`): a search
 * result's group is scrolled to once it has rendered (the numbers may still be on their way).
 */
export function UsagePage() {
  const t = useT();
  const target = useStore((s) => s.settingsTarget);
  useEffect(() => {
    if (!target) return;
    const until = Date.now() + TARGET_WAIT_MS;
    let frame = 0;
    const look = () => {
      const el = document.getElementById(target);
      if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      else if (Date.now() < until) frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageStrip title={t('settings.page.usage')} />
      <div className="me-1.5 mb-3 min-h-0 flex-1 overflow-y-auto outline-none [scrollbar-gutter:stable]">
        <div className="settings-page mx-auto flex w-full max-w-4xl flex-col gap-7 pt-1 pe-4 pb-9 ps-8">
          <UsageSection />
        </div>
      </div>
    </div>
  );
}
