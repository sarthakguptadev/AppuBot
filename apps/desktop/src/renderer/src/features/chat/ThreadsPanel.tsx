/**
 * The side panel's first tab, Threads: every thread of the bot on screen, the latest activity first, each with its
 * last message, time, unread dot and state; a click opens it, and it renames in place or deletes (asked first) on
 * hover (the header switcher's own row, `ThreadRow`). New thread is the tab's one action, at its top right. Where the
 * computer has side threads, each chat is followed by its own, one step in with their marks (the sidebar's list).
 */
import { useEffect, useMemo, useState } from 'react';
import { isLiveTask, liveUnder, taskState } from '@appubot/chat-core';
import { MessageSquare, SquarePen } from '../../components/ui/icons';
import { Button, EmptyState } from '../../components/ui';
import { PanelHeader } from '../../components/layout/PanelChrome';
import { sideMark, wholeList } from '../../components/layout/ThreadList';
import { openThread, startThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { selectSelectedBot, upsertThreads, useStore } from '../../lib/store';
import { ThreadRow } from './ThreadSwitcher';
import { useT } from '../../lib/i18n';

export function ThreadsPanel() {
  const t = useT();
  const bot = useStore(selectSelectedBot);
  const all = useStore((s) => s.threads);
  const onScreenId = useStore((s) => s.selectedThreadId);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pendingPermissions);
  const botId = bot?.id;
  const sideThreads = useStore((s) => s.sideThreads);
  // with side threads, each chat followed by its own, one step in (the sidebar's list, opened in full)
  const rows = useMemo(() => (botId ? wholeList(all, botId, sideThreads) : []), [all, botId, sideThreads]);
  const waiting = useMemo(() => new Set(pending.map((p) => p.threadId)), [pending]);
  const now = useNow();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // the bot's whole list (the snapshot carries 200 threads in all), as the header's switcher asks on opening
  useEffect(() => {
    setRenaming(null);
    if (!botId) return;
    rpc('threads.list', { botId, limit: 200 }).then((list) => upsertThreads(list)).catch(() => undefined);
  }, [botId]);

  if (!bot) return <EmptyState title={t('chat.threads.noBot')} body={t('chat.threads.pickBot')} />;
  const newThread = async () => {
    if (starting) return;
    setStarting(true);
    await startThread(bot.id);
    setStarting(false);
  };

  return (
    <div className="flex h-full flex-col">
      <PanelHeader actions={<Button variant="secondary" size="sm" icon={SquarePen} loading={starting} onClick={() => void newThread()}>{t('chat.failure.newThread')}</Button>} />
      {/* room under the last row for the support bubble in the window's corner */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-24">
        {rows.length ? (
          <div role="listbox" aria-label={t('chat.threads.label', { name: bot.name })}>
            {rows.map(({ thread: t, nested }) => {
              const state = { unread: !!unread[t.id], waiting: t.status === 'waiting' || waiting.has(t.id), working: t.status === 'running' };
              return (
              <ThreadRow
                key={t.id}
                t={t} now={now}
                active={false} onScreen={t.id === onScreenId} unread={state.unread}
                waiting={state.waiting}
                side={t.task ? { mark: sideMark(t, all, state), under: liveUnder(all, t.id), live: isLiveTask(t), failed: taskState(t) === 'failed' } : undefined}
                nested={nested}
                renaming={renaming === t.id}
                onHover={() => undefined}
                onOpen={() => void openThread(t.id)}
                onRename={() => setRenaming(t.id)}
                onRenamed={() => setRenaming(null)}
              />
              );
            })}
          </div>
        ) : (
          <EmptyState icon={MessageSquare} title={t('chat.threads.none')} body={t('chat.threads.firstMessage', { name: bot.name })} />
        )}
      </div>
    </div>
  );
}
