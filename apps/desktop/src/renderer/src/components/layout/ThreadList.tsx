import { t as tr, tn, useT } from '../../lib/i18n';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Transition } from 'motion/react';
import { botThreads, threadActiveAt, type Bot, type TaskState, type Thread } from '@appubot/protocol';
import { isLiveState, listedThreads, liveUnder, rollUpState, taskState, threadTitle, timeAgo, type ListedThread } from '@appubot/chat-core';
import { MoreHorizontal, Pencil, RefreshCw, Square, SquarePen, Trash2 } from '../ui/icons';
import { Button, Menu, Spinner, cn, type MenuItem } from '../ui';
import { call, deleteThread, openThread, renameThread, startThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { upsertThreads, useStore } from '../../lib/store';

/** threads an expanded bot shows at first, and how many more each "Show more" adds */
const THREADS_SHOWN = 5;
const THREADS_MORE = 10;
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
const ROW_HOVER = 'transition-[background-color] duration-[120ms] ease-[var(--ease-t3)] motion-reduce:transition-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]';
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
 * while it waits on you (the same in grey while a side thread waits on the thread that started it), turning while it
 * works, blue when unread; a side thread's breathing ring while queued, a small square once stopped, the danger dot
 * when it failed, a check when done. `fresh`: it just got there, so a failure nudges and a check draws in.
 */
export function StatusMark({ mark, fresh }: { mark: ThreadMark; fresh?: boolean }) {
  const tr = useT();
  if (!mark) return null;
  const cell = (label: string, child: ReactNode) => <span role="img" aria-label={label} data-mark={mark} className="grid size-[11px] shrink-0 place-items-center">{child}</span>;
  switch (mark) {
    case 'working': return cell(tr('shared.roster.working'), <Spinner size={11} className="text-fg-2" />);
    case 'waiting': return cell(tr('sidebar.needsYou'), <span className="task-halo relative size-[7px] rounded-full bg-attention" />);
    case 'blocked': return cell(tr('sidebar.task.blocked'), <span className={cn('task-halo relative size-[7px] rounded-full', QUIET)} />);
    case 'unread': return cell(tr('sidebar.unread'), <span className="size-[7px] rounded-full bg-unread" />);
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
 * stands, or else when it was last active. Then "Show more" while there are more: finished side threads (under their
 * own chat) and older chats, ten at a time. The open thread always shows, however far down it is. Opening it brings the
 * bot's whole list in (the snapshot carries 200 threads in all).
 */
export function BotThreads({ bot }: { bot: Bot }) {
  const tr = useT();
  const reduced = !!useReducedMotion();
  const all = useStore((s) => s.threads);
  const onScreenId = useStore((s) => s.selectedThreadId);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pendingPermissions);
  const arrived = useArrivals(all, bot.id);
  const landing = useMemo(() => new Set([...arrived].filter(([, s]) => s === 'done').map(([id]) => id)), [arrived]);
  /** rows from behind Show more on screen, in its order */
  const [more, setMore] = useState(0);
  /** rows from here on (of those behind Show more) came with the last "Show more": they come in one after another */
  const [arrivedFrom, setArrivedFrom] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const rows = useMemo(() => listedThreads(all, bot.id, { shown: THREADS_SHOWN, landing, open: more > 0 }), [all, bot.id, landing, more]);
  const behind = useMemo(() => rows.filter((r) => r.hidden).map((r) => r.thread.id), [rows]);
  const shown = useMemo(() => {
    const out = new Set(behind.slice(0, more));
    return rows.filter((r) => !r.hidden || out.has(r.thread.id) || r.thread.id === onScreenId);
  }, [rows, behind, more, onScreenId]);
  const left = behind.filter((id, i) => i >= more && id !== onScreenId).length;

  useEffect(() => {
    void rpc('threads.list', { botId: bot.id, limit: 200 }).then((l) => upsertThreads(l)).catch(() => undefined);
  }, [bot.id]);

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
            const at = behind.indexOf(t.id);
            const delay = at < 0 ? 0 : Math.max(0, Math.min(at - arrivedFrom, 9)) * 0.028;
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
                transition={reduced ? STILL : { ...SPRING, opacity: { duration: 0.18, delay }, y: { ...SPRING, delay } }}
                className="relative overflow-hidden"
              >
                <ThreadRow
                  t={t}
                  state={state}
                  side={t.task ? { mark: sideMark(t, all, state), under: liveUnder(all, t.id), fresh: arrived.has(t.id) } : undefined}
                  nested={nested}
                  renaming={renaming === t.id} onRename={() => setRenaming(t.id)} onRenamed={() => setRenaming(null)}
                />
              </motion.li>
            );
          })}
        </AnimatePresence>
        {left > 0 ? (
          <motion.li layout={reduced ? false : 'position'} transition={reduced ? STILL : SPRING}>
            <button
              type="button"
              onClick={() => { setArrivedFrom(more); setMore(Math.min(behind.length, more + THREADS_MORE)); }}
              className={cn(ROW, ROW_HOVER, 'h-7 text-muted/80 hover:text-fg-2')}
            >
              {tn('nav.botThreads.more', Math.min(THREADS_MORE, left))}
            </button>
          </motion.li>
        ) : null}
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
function ThreadRow({ t, state, side, nested, renaming, onRename, onRenamed }: {
  t: Thread; state: RowState;
  side?: { mark: ThreadMark; under: number; fresh: boolean };
  nested?: boolean;
  renaming: boolean; onRename: () => void; onRenamed: () => void;
}) {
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
  const save = () => { if (ended.current) return; ended.current = true; const v = draft; onRenamed(); void renameThread(t.id, v); };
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
  return (
    <div
      className="group/thread relative"
      onContextMenu={(e) => { e.preventDefault(); e.currentTarget.querySelector<HTMLButtonElement>('[data-thread-actions]')?.click(); }}
    >
      <button
        type="button"
        aria-current={state.onScreen || undefined}
        onClick={() => void openThread(t.id)}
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
          ) : markOf(state) ? <StatusMark mark={markOf(state)} /> : timeAgo(threadActiveAt(t))}
        </span>
      </button>
      <span className="pointer-events-none absolute top-1/2 end-1 flex -translate-y-1/2 opacity-0 transition-opacity group-hover/thread:pointer-events-auto group-hover/thread:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100">
        <Menu
          trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={MoreHorizontal} aria-label={tr('sidebar.actions', { name: title })} data-thread-actions className="size-[22px] aria-expanded:bg-surface-3" />}
          items={side ? sideActions(t) : [
            { label: tr('common.rename'), icon: Pencil, onSelect: onRename },
            { label: tr('sidebar.newThread'), icon: SquarePen, onSelect: () => void startThread(t.botId) },
            'separator',
            { label: tr('sidebar.deleteThread'), icon: Trash2, danger: true, onSelect: () => deleteThread(t.id) },
          ]}
        />
      </span>
    </div>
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
export function sideActions(t: Thread): (MenuItem | 'separator')[] {
  const s = taskState(t);
  const act = (action: 'stop' | 'retry') => void call('threads.task', { id: t.id, action }, { errorTitle: action === 'stop' ? tr('composer.stopFailed') : undefined });
  const first: (MenuItem | 'separator')[] = isLiveState(s) ? [{ label: tr('composer.stop'), icon: Square, onSelect: () => act('stop') }]
    : s === 'failed' ? [{ label: tr('chat.failure.retry'), icon: RefreshCw, onSelect: () => act('retry') }] : [];
  return [...first, ...(first.length ? ['separator' as const] : []), { label: tr('sidebar.deleteThread'), icon: Trash2, danger: true, onSelect: () => deleteThread(t.id) }];
}
