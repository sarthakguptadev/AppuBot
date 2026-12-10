import { PageStrip } from '../../components/layout/PageHeader';
import { useT } from '../../lib/i18n';
import { UsageSection } from '../settings/sections/Usage';

/**
 * Usage, in the chat's place (a rail page): each agent's plan limits, then what the agents used and cost, by day, model,
 * agent and bot, then the year of activity. Settings › Usage shows the same.
 */
export function UsagePage() {
  const t = useT();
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
