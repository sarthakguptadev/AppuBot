import { t as tr, useT } from '../../lib/i18n';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Transition } from 'motion/react';
import { botThreads, threadActiveAt, type Bot, type TaskState, type Thread, type ThreadHold } from '@appubot/protocol';
import { holdTime, isGoing, isLiveState, listedThreads, liveUnder, rollUpState, taskState, threadTitle, timeAgo, type ListedThread } from '@appubot/chat-core';
import { Clock, MoreHorizontal, RefreshCw, Square, Trash2 } from '../ui/icons';
import { Button, Icon, Menu, StatusOrb, cn, contextMenu, type MenuItem } from '../ui';
import { useNow } from '../../lib/hooks';
import { threadMenuItems } from './rowMenus';
import { call, deleteThread, openThread, renameThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { ui, upsertThreads, useStore } from '../../lib/store';
import { actOn } from '../../features/cloud/awayActions';
import { openOnComputer } from '../../features/cloud/openOn';

/** threads an expanded bot shows at first, and how many more each "Show more" adds */
const THREADS_SHOWN = 5;
/** a side thread that just finished keeps its place this long while its check draws, then goes under Show more */
export const LANDING_MS = 1400;

const SPRING: Transition = { type: 'spring', stiffness: 520, damping: 42, mass: 0.8 };
const STILL: Transition = { duration: 0 };
/**
 * Plain indented rows: their fill starts 10px before the bot's name (54px in: the row's 8px inset, the 36px avatar,
 * the 10px gap) so the titles line up with it. Rows hover quieter than the bot row's own fill; the open one has the
 * darker fill. A side thread's row sits one step (12px) further in, under the chat that started it.
 */
const ROW = 'no-drag flex h-[30px] w-full min-w-0 items-center gap-2 squircle rounded-row pe-2 ps-2.5 text-start text-ui leading-normal outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]';
const ROW_NESTED = 'ps-[22px]';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]';

type RowState = { onScreen: boolean; unread: boolean; waiting: boolean; working: boolean };

/**
 * Where a thread (or, on a closed bot's row, the busiest of its threads) stands, strongest first. A side thread's
 * own states besides: blocked (it asked the thread that started it), queued (waiting for a free slot), stopped,
 * failed and done.
 */
export type ThreadMark = 'waiting' | 'working' | 'unread' | 'queued' | 'blocked' | 'stopped' | 'failed' | 'done' | null;
const markOf = (s: Omit<RowState, 'onScreen'>): ThreadMark => (s.waiting ? 'waiting' : s.working ? 'working' : s.unread ? 'unread' : null);

/**
 * Where a side thread's row stands: while it goes, the strongest state under it (chat-core `rollUpState`); once it
 * ended, its own (what was stopped under a finished one doesn't turn its check into a square).
 */
export function shownState(t: Thread, all: readonly Thread[]): TaskState {
  const own = taskState(t) ?? 'working';
  return isLiveState(own) ? rollUpState(t, all) ?? own : own;
}

/**
 * A side thread's mark: where its row stands (`shownState`), waiting on you whatever the task says while one of its
 * approvals is open, and unread over done.
 */
export function sideMark(t: Thread, all: readonly Thread[], s: Omit<RowState, 'onScreen'>): ThreadMark {
  if (s.waiting) return 'waiting';
  const st = shownState(t, all);
  if (st === 'done') return s.unread ? 'unread' : 'done';
  return st;
}

/** marks that ask nothing of the person: grey ink */
const QUIET = 'bg-[color-mix(in_srgb,var(--ab-fg)_38%,transparent)]';

/**
 * A small mark at the end of a row, in an 11px cell so every kind lines up: the attention dot with a pulsing halo
 * while it waits on you (the same in grey while a side thread waits on the thread that started it), the status orb
 * while it works, blue when unread; a side thread's breathing ring while queued, a small square once stopped, the danger dot
 * when it failed, a check when done. `fresh`: it just got there, so a failure nudges and a check draws in.
 */
export function StatusMark({ mark, fresh }: { mark: ThreadMark; fresh?: boolean }) {
  const tr = useT();
  if (!mark) return null;
  const cell = (label: string, child: ReactNode) => <span role="img" aria-label={label} data-mark={mark} className="grid size-[11px] shrink-0 place-items-center">{child}</span>;
  switch (mark) {
    case 'working': return cell(tr('shared.roster.working'), <StatusOrb state="working" size={11} />);
    case 'waiting': return cell(tr('sidebar.needsYou'), <span className="ab-dot task-halo relative size-[7px] rounded-full bg-attention" />);
    case 'blocked': return cell(tr('sidebar.task.blocked'), <span className={cn('task-halo relative size-[7px] rounded-full', QUIET)} />);
    case 'unread': return cell(tr('sidebar.unread'), <span className="ab-dot size-[7px] rounded-full bg-unread" />);
    case 'queued': return cell(tr('sidebar.task.queued'), <span className="task-breathe size-[8px] rounded-full shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--ab-fg)_50%,transparent)]" />);
    case 'stopped': return cell(tr('sidebar.task.stopped'), <span className={cn('size-[7px] rounded-[2px]', QUIET)} />);
    case 'failed': return cell(tr('sidebar.task.failed'), <span className={cn('size-[7px] rounded-full bg-danger', fresh && 'task-nudge')} />);
    case 'done': return cell(tr('sidebar.task.done'), (
      <svg viewBox="0 0 12 12" className={cn('size-[12px] text-[color-mix(in_srgb,var(--ab-fg)_45%,transparent)]', fresh && 'task-draw')} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M2.5 6.4 4.9 8.7 9.6 3.6" />
      </svg>
    ));
  }
}

/**
 * Side threads that just got to done or failed, for `LANDING_MS`: a done one keeps its place while its check draws
 * (chat-core `listedThreads`' `landing`), a failed one nudges its dot. What a list held when it came on screen isn't news.
 */
function useArrivals(all: readonly Thread[], botId: string): ReadonlyMap<string, TaskState> {
  const [arrived, setArrived] = useState<ReadonlyMap<string, TaskState>>(new Map());
  const was = useRef<Map<string, TaskState> | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => { for (const x of timers.current) clearTimeout(x); }, []);
  useEffect(() => {
    const first = was.current === null;
    const before = was.current ?? new Map<string, TaskState>();
    const now = new Map<string, TaskState>();
    const fresh: [string, TaskState][] = [];
    for (const t of all) {
      const s = t.botId === botId ? taskState(t) : undefined;
      if (!s) continue;
      now.set(t.id, s);
      const prev = before.get(t.id);
      if (!first && prev && prev !== s && (s === 'done' || s === 'failed')) fresh.push([t.id, s]);
    }
    was.current = now;
    if (!fresh.length) return;
    setArrived((m) => new Map([...m, ...fresh]));
    timers.current.push(setTimeout(() => setArrived((m) => {
      const next = new Map(m);
      for (const [id] of fresh) next.delete(id);
      return next;
    }), LANDING_MS));
  }, [all, botId]);
  return arrived;
}

/**
 * A bot's threads, opening under its row (chat-core `listedThreads`): its chats by latest activity, each followed by
 * its side threads that are still going (one step in), a chat with live ones on top; each row ending in where it
 * stands, or else when it was last active. Only what is still going: finished side threads and older chats are in
 * the side panel's Threads tab (Archived). Opening it brings the bot's whole list in (the snapshot carries 200 threads
 * in all).
 */
/** What a bot's list in the sidebar shows: its threads still going (one just finished keeps its place a moment, `landing`). */
export function sidebarRows<T extends Thread>(all: readonly T[], bot: Pick<Bot, 'id' | 'mainThreadId'>, landing?: ReadonlySet<string>): ListedThread<T>[] {
  return listedThreads(all, bot.id, { shown: THREADS_SHOWN, landing, main: bot.mainThreadId }).filter((r) => !r.hidden);
}

/** a bot on a computer not on screen: its list (rosters.ts) and its approvals, by the computer's key */
export interface AwayThreads { key: string; threads: readonly Thread[]; asks?: readonly { threadId: string }[] }

export function BotThreads({ bot, away }: { bot: Bot; away?: AwayThreads }) {
  const tr = useT();
  const reduced = !!useReducedMotion();
  const here = useStore((s) => s.threads);
  const all = away ? away.threads : here;
  const onScreenId = useStore((s) => (away ? null : s.selectedThreadId));
  const unread = useStore((s) => s.unread);
  const pendingHere = useStore((s) => s.pendingPermissions);
  const pending = away ? away.asks ?? [] : pendingHere;
  const arrived = useArrivals(all, bot.id);
  const landing = useMemo(() => new Set([...arrived].filter(([, s]) => s === 'done').map(([id]) => id)), [arrived]);
  const [renaming, setRenaming] = useState<string | null>(null);
  const shown = useMemo(() => sidebarRows(all, bot, landing), [all, bot, landing]);

  // a computer not on screen: its list is what it said (its watch keeps it), and nothing is asked of it
  useEffect(() => {
    if (away) return;
    void rpc('threads.list', { botId: bot.id, limit: 200 }).then((l) => upsertThreads(l)).catch(() => undefined);
  }, [bot.id, !away]);

  return (
    <motion.div
      initial={{ height: 0, opacity: 0 }}
      animate={{ height: 'auto', opacity: 1 }}
      exit={{ height: 0, opacity: 0 }}
      transition={reduced ? STILL : { height: SPRING, opacity: { duration: 0.16 } }}
      className="overflow-hidden"
    >
      <ul className="mt-0.5 mb-2 ms-[44px] flex flex-col" aria-label={tr('nav.botThreads', { name: bot.name })}>
        <AnimatePresence initial={false}>
          {shown.map(({ thread: t, nested }) => {
            const state = {
              onScreen: t.id === onScreenId,
              unread: !!unread[t.id],
              waiting: t.status === 'waiting' || pending.some((p) => p.threadId === t.id),
              working: t.status === 'running',
            };
            return (
              <motion.li
                key={t.id}
                data-thread-id={t.id}
                data-nested={nested || undefined}
                layout={reduced ? false : 'position'}
                initial={reduced ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0, height: 'auto' }}
                exit={reduced ? { opacity: 0 } : { opacity: 0, height: 0 }}
                transition={reduced ? STILL : { ...SPRING, opacity: { duration: 0.18 } }}
                className="relative overflow-hidden"
              >
                <ThreadRow
                  t={t}
                  state={state}
                  side={t.task ? { mark: sideMark(t, all, state), under: liveUnder(all, t.id), fresh: arrived.has(t.id) } : undefined}
                  nested={nested}
                  awayKey={away?.key}
                  archivable={!!bot.mainThreadId && t.id !== bot.mainThreadId}
                  renaming={renaming === t.id} onRename={() => setRenaming(t.id)} onRenamed={() => setRenaming(null)}
                />
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
    </motion.div>
  );
}

/**
 * A thread under its bot: opens on click; its actions under the pointer and on right-click; Rename edits the title in
 * place. Its end says where it stands, else when it was last active. A side thread's (`side`) ends in its mark, after
 * a count of the side threads still going under it; its actions stop it while it goes, try a failed one again, or
 * delete it (and everything under it).
 */
function ThreadRow({ t, state, side, nested, renaming, onRename, onRenamed, awayKey, archivable }: {
  t: Thread; state: RowState;
  /** it may be archived, as the Threads tab offers it: the bot keeps a main chat (its list groups) and this isn't it */
  archivable: boolean;
  side?: { mark: ThreadMark; under: number; fresh: boolean };
  nested?: boolean;
  renaming: boolean; onRename: () => void; onRenamed: () => void;
  /** its computer isn't on screen: opening it or acting on it puts that one on screen first (features/cloud/awayActions.ts) */
  awayKey?: string;
}) {
  /** the action on this chat, on its own computer */
  const there = (fn: () => unknown) => (awayKey ? void actOn(awayKey, { threadId: t.id }, fn) : void fn());
  const tr = useT();
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  /** the edit ended (saved or cancelled): the blur of the input going away must not save it again */
  const ended = useRef(false);
  useEffect(() => {
    if (!renaming) return;
    ended.current = false;
    setDraft(threadTitle(t));
    requestAnimationFrame(() => input.current?.select());
  }, [renaming]);
  const save = () => { if (ended.current) return; ended.current = true; const v = draft; onRenamed(); there(() => renameThread(t.id, v)); };
  const cancel = () => { ended.current = true; onRenamed(); };

  if (renaming) {
    return (
      <div className="flex h-[30px] w-full items-center ps-1">
        <input
          ref={input}
          value={draft}
          maxLength={120}
          aria-label={tr('sidebar.threadName')}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); save(); }
            else if (e.key === 'Escape') { e.preventDefault(); cancel(); }
          }}
          className="ab-pill squircle no-drag h-6 w-full rounded-md bg-surface-2 px-2 text-ui text-fg outline-none shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_22%,transparent)]"
        />
      </div>
    );
  }

  const title = threadTitle(t);
  const task = taskState(t);
  const open = () => (awayKey ? void openOnComputer(awayKey, { threadId: t.id }) : void openThread(t.id));
  const items = threadMenuItems({
    side: side ? { live: isLiveState(task), failed: task === 'failed' } : undefined,
    unread: state.unread,
    onScreen: state.onScreen,
    archive: !archivable || isGoing(t) ? undefined : t.archivedAt ? 'unarchive' : 'archive',
    on: {
      open,
      rename: onRename,
      markRead: () => ui.markRead(t.id),
      markUnread: () => ui.markUnread(t.id),
      stop: () => there(() => call('threads.task', { id: t.id, action: 'stop' }, { errorTitle: tr('composer.stopFailed') })),
      retry: () => there(() => call('threads.task', { id: t.id, action: 'retry' })),
      archive: () => there(() => call('threads.archive', { id: t.id, archived: !t.archivedAt })),
      remove: () => there(() => deleteThread(t.id)),
    },
  });
  return (
    <div className="group/thread relative" onContextMenu={contextMenu(items)}>
      <button
        type="button"
        aria-current={state.onScreen || undefined}
        onClick={open}
        title={title}
        className={cn(ROW, nested && ROW_NESTED, state.onScreen ? ROW_ON : 'transition-[background-color] duration-[120ms] ease-[var(--ease-t3)] motion-reduce:transition-none group-hover/thread:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]')}
      >
        <span
          dir="auto"
          className={cn(
            'min-w-0 flex-1 truncate',
            state.onScreen ? 'text-fg' : state.unread || state.waiting ? 'text-fg-2 group-hover/thread:text-fg' : 'text-muted group-hover/thread:text-fg-2',
            (state.onScreen || state.unread) && 'font-medium',
          )}
        >
          {title}
        </span>
        <span className="flex shrink-0 items-center text-note tabular-nums text-muted/80 transition-opacity group-focus-within/thread:opacity-0 group-hover/thread:opacity-0 group-has-[[aria-expanded=true]]/thread:opacity-0">
          {side ? (
            <>
              <SideCount count={side.under} />
              <StatusMark mark={side.mark} fresh={side.fresh} />
            </>
          ) : t.held ? <LimitChip held={t.held} /> : markOf(state) ? <StatusMark mark={markOf(state)} /> : timeAgo(threadActiveAt(t))}
        </span>
      </button>
      <span className="pointer-events-none absolute top-1/2 end-1 flex -translate-y-1/2 opacity-0 transition-opacity group-hover/thread:pointer-events-auto group-hover/thread:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
        <Menu
          trigger={(p) => <Button {...p} size="icon-xs" variant="plain" icon={MoreHorizontal} aria-label={tr('sidebar.actions', { name: title })} data-thread-actions className="size-[22px]" />}
          items={items}
        />
      </span>
    </div>
  );
}

/** when a held message goes (`Thread.held`): "16:40" today, "Thu 09:00" on another day; undefined while not known */
const heldTime = (held: ThreadHold, now: number): string | undefined => (held.until && held.until > now ? holdTime(held.until, now) : undefined);

/** a row's line while its message waits on a usage limit: "Waiting for limit · 16:40" */
export function heldLine(held: ThreadHold, now = Date.now()): string {
  const time = heldTime(held, now);
  return time ? tr('sidebar.hold.line', { time }) : tr('sidebar.hold.lineLater');
}

/** A row whose message waits on a usage limit: a small grey chip with a clock and when it goes ("Limit" while not known). */
export function LimitChip({ held }: { held: ThreadHold }) {
  const now = useNow();
  return (
    <span title={heldLine(held, now)} className="ab-pill inline-flex h-4 shrink-0 items-center gap-[3px] rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] ps-1 pe-1.5 text-[10.5px] leading-none font-medium tabular-nums text-muted">
      <Icon icon={Clock} size={10} className="shrink-0" />
      {heldTime(held, now) ?? tr('sidebar.hold.limit')}
    </span>
  );
}

/** the count of side threads still going under a row, before its mark: a small grey pill (nothing at none) */
export function SideCount({ count }: { count: number }) {
  const tr = useT();
  if (!count) return null;
  return <span title={tr('sidebar.task.under', { count })} className="ab-pill me-1.5 grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] px-1 text-[10.5px] leading-none font-medium text-muted">{count}</span>;
}

/**
 * The rows of a bot's whole list (the side panel's Threads tab): with side threads (`sideThreads`, the computer
 * named them), chat-core `listedThreads` opened in full, each chat followed by its side threads; else its threads by
 * latest activity, as before.
 */
export function wholeList(all: readonly Thread[], botId: string, sideThreads: boolean): ListedThread<Thread>[] {
  if (sideThreads) return listedThreads(all, botId, { open: true });
  return botThreads(all, botId).filter((t) => !t.task).map((thread) => ({ thread, nested: false, hidden: false }));
}

/** A side thread's actions: Stop while it goes (it and everything under it), Try again once it failed, Delete. */
export function sideActions(t: Thread, there: (fn: () => unknown) => void = (fn) => void fn()): (MenuItem | 'separator')[] {
  const s = taskState(t);
  const act = (action: 'stop' | 'retry') => there(() => call('threads.task', { id: t.id, action }, { errorTitle: action === 'stop' ? tr('composer.stopFailed') : undefined }));
  const first: (MenuItem | 'separator')[] = isLiveState(s) ? [{ label: tr('composer.stop'), icon: Square, onSelect: () => act('stop') }]
    : s === 'failed' ? [{ label: tr('chat.failure.retry'), icon: RefreshCw, onSelect: () => act('retry') }] : [];
  return [...first, ...(first.length ? ['separator' as const] : []), { label: tr('sidebar.deleteThread'), icon: Trash2, danger: true, onSelect: () => there(() => deleteThread(t.id)) }];
}
