// Today: what the bots did in the last day, in three groups (chat-core `todayItems`): what needs you (an approval,
// a question, a failed turn, a stuck goal), replies you haven't read, and what finished. Each row is the side panel's
// thread row with its bot's picture, and opens its chat.
import { useMemo } from 'react';
import { shownPreview, stripMarkdown } from '@appubot/protocol';
import { TODAY_GROUPS, rosterTime, threadTitle, todayItems, type TodayGroup, type TodayItem } from '@appubot/chat-core';
import { Sun } from '../../components/ui/icons';
import { BotAvatar, EmptyState, Spinner, cn } from '../../components/ui';
import { PAGE_COLUMN, PAGE_LABEL, PAGE_ROW, PageHeader } from '../../components/layout/PageHeader';
import { openThread } from '../../lib/actions';
import { useNow } from '../../lib/hooks';
import { useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';

const GROUP_KEY = { needs: 'sidebar.needsYou', info: 'today.info', done: 'today.done' } as const satisfies Record<TodayGroup, string>;

/** The Today page's items, from what the app already holds. */
export function useTodayItems(): TodayItem[] {
  const threads = useStore((s) => s.threads);
  const routines = useStore((s) => s.routines);
  const pending = useStore((s) => s.pendingPermissions);
  const unread = useStore((s) => s.unread);
  const now = useNow(60_000);
  return useMemo(
    () => todayItems({ threads, routines, waiting: new Set(pending.map((p) => p.threadId)), unread: new Set(Object.keys(unread)), now }),
    [threads, routines, pending, unread, now],
  );
}

export function TodayView() {
  const t = useT();
  const items = useTodayItems();
  // until the computer's first snapshot, an empty page would say "All clear" for nothing
  const hydrated = useStore((s) => s.hydrated);
  const now = useNow();
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader icon={Sun} title={t('today.title')} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        {!hydrated ? (
          <div className="flex justify-center py-16"><Spinner size={14} className="text-muted" /></div>
        ) : items.length ? (
          <div className={PAGE_COLUMN}>
            {TODAY_GROUPS.map((g) => {
              const rows = items.filter((x) => x.group === g);
              return rows.length ? (
                <section key={g} aria-label={t(GROUP_KEY[g])}>
                  <h2 className={PAGE_LABEL}>{t(GROUP_KEY[g])}</h2>
                  <ul className="flex flex-col gap-px">{rows.map((x) => <li key={x.threadId}><TodayRow item={x} now={now} /></li>)}</ul>
                </section>
              ) : null;
            })}
          </div>
        ) : (
          <EmptyState icon={Sun} title={t('today.empty')} className="h-full" />
        )}
      </div>
    </div>
  );
}

/** One chat: its bot's picture, its name (the routine's, when a run was its last word) and time, its last line. */
function TodayRow({ item, now }: { item: TodayItem; now: number }) {
  const t = useT();
  const bot = useStore((s) => s.bots.find((b) => b.id === item.botId));
  const thread = useStore((s) => s.threads.find((x) => x.id === item.threadId));
  const preview = stripMarkdown(shownPreview(thread?.lastMessagePreview));
  const unread = item.group === 'info';
  return (
    <button type="button" onClick={() => void openThread(item.threadId)} className={PAGE_ROW}>
      <BotAvatar bot={bot} size={36} still />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="flex min-w-0 items-center gap-1.5">
          <span dir="auto" className={cn('min-w-0 truncate text-copy text-fg', unread && 'font-semibold')}>{item.routine ?? threadTitle(thread)}</span>
          <span className="min-w-1 flex-1" />
          {item.group === 'needs' ? <span role="img" aria-label={t('sidebar.needsYou')} className={cn('size-2 shrink-0 rounded-full', item.reason === 'error' ? 'bg-danger' : 'bg-attention')} /> : null}
          {unread ? <span role="img" aria-label={t('sidebar.unread')} className="size-2 shrink-0 rounded-full bg-unread" /> : null}
          <time className="shrink-0 text-note tabular-nums text-muted">{rosterTime(item.at, now)}</time>
        </span>
        <span dir="auto" className={cn('truncate text-ui leading-[17px]', unread ? 'text-fg-2' : 'text-muted')}>
          {bot ? <span className="text-fg-2">{bot.name} · </span> : null}{preview}
        </span>
      </span>
    </button>
  );
}
