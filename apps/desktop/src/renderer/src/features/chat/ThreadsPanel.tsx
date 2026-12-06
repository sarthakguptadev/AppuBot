/**
 * The side panel's first tab, Threads: every thread of the bot on screen, the latest activity first, each with its
 * last message, time, unread dot and state; a click opens it, and it renames in place or deletes (asked first) on
 * hover (the header switcher's own row, `ThreadRow`). A bot keeps its chat: side threads come from the bot, so the tab
 * has no New thread. Where the computer has side threads, it lists them as the sidebar does (chat-core
 * `listedThreads`): the chat on top with its side threads still going one step in under it, then "Show N more" for
 * finished side threads and older chats.
 */
import { useEffect, useMemo, useState } from 'react';
import { isLiveTask, listedThreads, liveUnder, taskState, type ListedThread } from '@appubot/chat-core';
import type { Thread } from '@appubot/protocol';
import { MessageSquare } from '../../components/ui/icons';
import { EmptyState, cn } from '../../components/ui';
import { ROW_HOVER } from '../../components/layout/PanelChrome';
import { sideMark, wholeList } from '../../components/layout/ThreadList';
import { openThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { selectSelectedBot, upsertThreads, useStore } from '../../lib/store';
import { ThreadRow } from './ThreadSwitcher';
import { tn, useT } from '../../lib/i18n';

/**
 * The tab's rows: with side threads, the sidebar's list (chat-core `listedThreads`), the rows behind Show more marked
 * `hidden` until `more`, then in tree order; else every chat, as before side threads.
 */
export function panelList(all: readonly Thread[], botId: string, sideThreads: boolean, more: boolean, main?: string): ListedThread<Thread>[] {
  return sideThreads || main ? listedThreads(all, botId, { open: more, main }) : wholeList(all, botId, false);
}

export function ThreadsPanel() {
  const t = useT();
  const bot = useStore(selectSelectedBot);
  const all = useStore((s) => s.threads);
  const onScreenId = useStore((s) => s.selectedThreadId);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pendingPermissions);
  const botId = bot?.id;
  const sideThreads = useStore((s) => s.sideThreads);
  /** the rows behind Show more are on screen */
  const [more, setMore] = useState(false);
  const rows = useMemo(() => (botId ? panelList(all, botId, sideThreads, more, bot?.mainThreadId) : []), [all, botId, sideThreads, more, bot?.mainThreadId]);
  const shown = useMemo(() => (more ? rows : rows.filter((r) => !r.hidden || r.thread.id === onScreenId)), [rows, more, onScreenId]);
  const left = rows.length - shown.length;
  const waiting = useMemo(() => new Set(pending.map((p) => p.threadId)), [pending]);
  const now = useNow();
  const [renaming, setRenaming] = useState<string | null>(null);

  // the bot's whole list (the snapshot carries 200 threads in all), as the header's switcher asks on opening
  useEffect(() => {
    setRenaming(null);
    setMore(false);
    if (!botId) return;
    rpc('threads.list', { botId, limit: 200 }).then((list) => upsertThreads(list)).catch(() => undefined);
  }, [botId]);

  if (!bot) return <EmptyState title={t('chat.threads.noBot')} body={t('chat.threads.pickBot')} />;

  return (
    <div className="flex h-full flex-col">
      {/* room under the last row for the support bubble in the window's corner */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-24">
        {shown.length || left > 0 ? (
          <div role="listbox" aria-label={t('chat.threads.label', { name: bot.name })}>
            {shown.map(({ thread: t, nested }) => {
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
            {left > 0 ? (
              <button
                type="button"
                onClick={() => setMore(true)}
                className={cn('squircle flex h-8 w-full items-center rounded-row px-2.5 text-start text-ui text-muted outline-none hover:text-fg-2', ROW_HOVER)}
              >
                {tn('nav.botThreads.more', left)}
              </button>
            ) : null}
          </div>
        ) : (
          // with a main thread, the bot starts threads itself (a computer from before: your first message makes one)
          <EmptyState icon={MessageSquare} title={t('chat.threads.none')} body={bot.mainThreadId ? undefined : t('chat.threads.firstMessage', { name: bot.name })} />
        )}
      </div>
    </div>
  );
}
