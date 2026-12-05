// Home: the day as pictures. The bots' usage drawn in dots, the day's numbers as tiles, every bot with its state, what
// needs you handled in place (features/today), the routines due on a timeline. Laid out in Dashboard.tsx.
import { House } from '../../components/ui/icons';
import { EmptyState, Spinner } from '../../components/ui';
import { PageHeader } from '../../components/layout/PageHeader';
import { useNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { useTodayDemo } from '../../dev/todayDemo';
import { useTodayFeed } from '../today/TodayView';
import { greetingKey } from './home';
import { HomeDashboard } from './Dashboard';
import './home.css';

export function HomeView() {
  const t = useT();
  useTodayDemo();
  // until the computer's first snapshot, the page would show nothing for nothing
  const hydrated = useStore((s) => s.hydrated);
  const bots = useStore((s) => s.bots);
  const feed = useTodayFeed();
  const now = useNow(60_000);
  const greeting = <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.04em] text-fg">{t(greetingKey(new Date(now).getHours()))}</h2>;
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader icon={House} title={t('today.title')} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        {!hydrated ? (
          <div className="flex justify-center py-16"><Spinner size={14} className="text-muted" /></div>
        ) : !bots.length && !feed.length ? (
          <EmptyState icon={House} title={t('today.empty')} className="h-full" />
        ) : <HomeDashboard greeting={greeting} />}
      </div>
    </div>
  );
}

