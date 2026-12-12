/**
 * The side panel's first tab, Threads: every thread of the bot on screen, the latest activity first, each with its
 * last message, time, unread dot and state; a click opens it, and it renames in place or deletes (asked first) on
 * hover (the header switcher's own row, `ThreadRow`). A bot keeps its chat: side threads come from the bot, so the tab
 * has no New thread. Where the computer has side threads, it lists them as the sidebar does (chat-core
 * `listedThreads`) in three groups (chat-core `threadGroups`): In progress (still going or waiting on someone, each
 * with its own still going one step in under it), open whenever the tab shows; Done (finished, stopped or failed, each
 * with Archive on hover) and Archived (what the person archived, with Unarchive), closed then.
 */
import { useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { THREAD_GROUPS, THREAD_GROUPS_OPEN, isGoing, isLiveTask, listedThreads, liveUnder, taskState, threadGroups, type ListedThread, type ThreadGroup } from '@appubot/chat-core';
import type { Thread } from '@appubot/protocol';
import { ChevronRight, MessageSquare } from '../../components/ui/icons';
import { Button, EmptyState, Icon, cn } from '../../components/ui';
import { sideMark, wholeList } from '../../components/layout/ThreadList';
import { call, deleteThread, openThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { selectSelectedBot, upsertThreads, useStore } from '../../lib/store';
import { isLocalId } from '../../lib/outbox';
import { ThreadRow } from './ThreadSwitcher';
import { useT } from '../../lib/i18n';

/** The tab's rows: with side threads, the sidebar's list (chat-core `listedThreads`) in tree order; else every chat, as before side threads. */
export function panelList(all: readonly Thread[], botId: string, sideThreads: boolean, main?: string): ListedThread<Thread>[] {
  return sideThreads || main ? listedThreads(all, botId, { open: true, main }) : wholeList(all, botId, false);
}


/** A group's row: its name, how many it holds, and a chevron that turns as it opens; `action` at its end. */
function GroupRow({ label, count, open, onToggle, action }: { label: string; count: number; open: boolean; onToggle: () => void; action?: ReactNode }) {
  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        data-thread-group
        className="squircle flex h-11 w-full items-center gap-2 rounded-row bg-surface-2 px-3.5 text-start outline-none transition-[background-color] duration-[120ms] ease-[var(--ease-t3)] motion-reduce:transition-none hover:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
      >
        <span className="truncate text-copy font-medium text-fg">{label}</span>
        <span className="shrink-0 text-copy tabular-nums text-muted">{count}</span>
        <Icon icon={ChevronRight} size={14} className={cn('shrink-0 text-muted transition-transform duration-200 ease-rare motion-reduce:transition-none rtl:-scale-x-100', open && 'rotate-90')} />
      </button>
      {action ? <span className="absolute inset-y-0 end-1.5 flex items-center">{action}</span> : null}
    </div>
  );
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
  const rows = useMemo(() => (botId ? panelList(all, botId, sideThreads, bot?.mainThreadId) : []), [all, botId, sideThreads, bot?.mainThreadId]);
  const grouped = sideThreads || !!bot?.mainThreadId;
  const groups = useMemo(() => threadGroups(rows), [rows]);
  const [open, setOpen] = useState<Record<ThreadGroup, boolean>>(THREAD_GROUPS_OPEN);
  // two or more threads at work: Stop all, on In progress's row
  const working = useMemo(() => groups.progress.filter((r) => r.thread.task && isLiveTask(r.thread)).map((r) => r.thread), [groups]);
  const stopAll = () => { for (const k of working) void call('threads.task', { id: k.id, action: 'stop' }, { errorTitle: t('composer.stopFailed') }); };
  const waiting = useMemo(() => new Set(pending.map((p) => p.threadId)), [pending]);
  const now = useNow();
  const [renaming, setRenaming] = useState<string | null>(null);
  /** the row Tab stops on (the arrows move it): the last one focused, else the chat on screen, else the first */
  const [focusId, setFocusId] = useState<string | null>(null);
  const shown = useMemo(() => (grouped ? THREAD_GROUPS.flatMap(([k]) => (open[k] ? groups[k] : [])) : rows).map((r) => r.thread.id), [grouped, groups, open, rows]);
  const tabStop = focusId && shown.includes(focusId) ? focusId : onScreenId && shown.includes(onScreenId) ? onScreenId : shown[0];

  /** ↑ ↓ Home End move between rows, Enter opens (the row is a button), F2 renames, Delete deletes (asked first) */
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = (e.target as HTMLElement).closest<HTMLElement>('[data-thread-open]');
    if (!from) return;
    const id = from.dataset.threadOpen!;
    if (e.key === 'F2') { e.preventDefault(); setRenaming(id); return; }
    if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); deleteThread(id); return; }
    const all = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[data-thread-open]'));
    const at = all.indexOf(from);
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
    if (to === null) return;
    e.preventDefault();
    const next = all[Math.max(0, Math.min(all.length - 1, to))];
    if (!next) return;
    setFocusId(next.dataset.threadOpen!);
    next.focus();
  };

  // the bot's whole list (the snapshot carries 200 threads in all), as the header's switcher asks on opening
  useEffect(() => {
    setRenaming(null);
    setOpen(THREAD_GROUPS_OPEN);
    if (!botId || isLocalId(botId)) return;
    rpc('threads.list', { botId, limit: 200 }).then((list) => upsertThreads(list)).catch(() => undefined);
  }, [botId]);

  const row = ({ thread: t, nested }: ListedThread<Thread>) => {
    const state = { unread: !!unread[t.id], waiting: t.status === 'waiting' || waiting.has(t.id), working: t.status === 'running' };
    return (
      <ThreadRow
        key={t.id}
        t={t} now={now}
        active={false} onScreen={t.id === onScreenId} unread={state.unread}
        waiting={state.waiting}
        side={t.task ? { mark: sideMark(t, all, state), under: liveUnder(all, t.id), live: isLiveTask(t), failed: taskState(t) === 'failed' } : undefined}
        nested={nested}
        archive={!grouped || t.id === bot?.mainThreadId || isGoing(t) ? undefined : t.archivedAt ? 'unarchive' : 'archive'}
        renaming={renaming === t.id}
        tabbable={t.id === tabStop}
        onHover={() => undefined}
        onOpen={() => void openThread(t.id)}
        onRename={() => setRenaming(t.id)}
        onRenamed={() => setRenaming(null)}
      />
    );
  };

  if (!bot) return <EmptyState title={t('chat.threads.noBot')} body={t('chat.threads.pickBot')} />;

  return (
    <div className="flex h-full flex-col">
      {/* room under the last row for the support bubble in the window's corner */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-24" onKeyDown={onKeyDown} onFocus={(e) => { const id = (e.target as HTMLElement).dataset.threadOpen; if (id) setFocusId(id); }}>
        {rows.length ? (
          grouped ? (
            <div className="flex flex-col gap-1.5">
              {THREAD_GROUPS.map(([k, label]) => groups[k].length ? (
                <section key={k}>
                  <GroupRow
                    label={t(label)} count={groups[k].length} open={open[k]} onToggle={() => setOpen((o) => ({ ...o, [k]: !o[k] }))}
                    action={k === 'progress' && working.length >= 2 ? <Button size="sm" variant="plain" onClick={stopAll}>{t('chat.task.stopAll')}</Button> : undefined}
                  />
                  {open[k] ? <div role="list" aria-label={t(label)} className="py-1">{groups[k].map(row)}</div> : null}
                </section>
              ) : null)}
            </div>
          ) : (
            <div role="list" aria-label={t('chat.threads.label', { name: bot.name })}>{rows.map(row)}</div>
          )
        ) : (
          // with a main thread, the bot starts threads itself (a computer from before: your first message makes one)
          <EmptyState icon={MessageSquare} title={t('chat.threads.none')} body={bot.mainThreadId ? undefined : t('chat.threads.firstMessage', { name: bot.name })} />
        )}
      </div>
    </div>
  );
}
