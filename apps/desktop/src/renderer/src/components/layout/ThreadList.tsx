import { t as tr, useT } from '../../lib/i18n';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Transition } from 'motion/react';
import { threadActiveAt, type Bot, type Thread, type ThreadHold } from '@appubot/protocol';
import { holdTime, isGoing, listedThreads, threadTitle, timeAgo, type ListedThread } from '@appubot/chat-core';
import { Clock, MoreHorizontal } from '../ui/icons';
import { Button, Icon, Menu, StatusOrb, cn, contextMenu } from '../ui';
import { useNow } from '../../lib/hooks';
import { threadMenuItems } from './rowMenus';
import { call, deleteThread, openThread, renameThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { ui, upsertThreads, useStore } from '../../lib/store';
import { TAB_ROW } from '../../lib/tabRow';
import { actOn } from '../../features/cloud/awayActions';
import { openOnComputer } from '../../features/cloud/openOn';

/** threads an expanded bot shows at first, and how many more each "Show more" adds */
const THREADS_SHOWN = 5;

const SPRING: Transition = { type: 'spring', stiffness: 520, damping: 42, mass: 0.8 };
const STILL: Transition = { duration: 0 };
/**
 * Plain indented rows: their fill starts 10px before the bot's name (54px in: the row's 8px inset, the 36px avatar,
 * the 10px gap) so the titles line up with it. Rows hover quieter than the bot row's own fill; the open one has the
 * darker fill.
 */
const ROW = 'no-drag flex h-[30px] w-full min-w-0 items-center gap-2 squircle rounded-row pe-2 ps-2.5 text-start text-ui leading-normal outline-none';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]';

type RowState = { onScreen: boolean; unread: boolean; waiting: boolean; working: boolean };

/** Where a thread (or, on a closed bot's row, the busiest of its threads) stands, strongest first. */
export type ThreadMark = 'waiting' | 'working' | 'unread' | null;
const markOf = (s: Omit<RowState, 'onScreen'>): ThreadMark => (s.waiting ? 'waiting' : s.working ? 'working' : s.unread ? 'unread' : null);

/**
 * A small mark at the end of a row, in an 11px cell so every kind lines up: the attention dot with a pulsing halo
 * while it waits on you, the status orb while it works, blue when unread.
 */
export function StatusMark({ mark }: { mark: ThreadMark }) {
  const tr = useT();
  if (!mark) return null;
  const cell = (label: string, child: ReactNode) => <span role="img" aria-label={label} data-mark={mark} className="grid size-[11px] shrink-0 place-items-center">{child}</span>;
  switch (mark) {
    case 'working': return cell(tr('shared.roster.working'), <StatusOrb state="working" size={11} />);
    case 'waiting': return cell(tr('sidebar.needsYou'), <span className="ab-dot task-halo relative size-[7px] rounded-full bg-attention" />);
    case 'unread': return cell(tr('sidebar.unread'), <span className="ab-dot size-[7px] rounded-full bg-unread" />);
  }
}

/**
 * What a bot's list in the sidebar shows (chat-core `listedThreads`): its threads still going, each row ending in where
 * it stands.
 */
export function sidebarRows<T extends Thread>(all: readonly T[], bot: Pick<Bot, 'id' | 'mainThreadId'>): ListedThread<T>[] {
  return listedThreads(all, bot.id, { shown: THREADS_SHOWN, main: bot.mainThreadId }).filter((r) => !r.hidden);
}

/** a bot on a computer not on screen: its list (rosters.ts) and its approvals, by the computer's key */
export interface AwayThreads { key: string; threads: readonly Thread[]; asks?: readonly { threadId: string }[] }

export function BotThreads({ bot, away }: { bot: Bot; away?: AwayThreads }) {
  const tr = useT();
  const reduced = !!useReducedMotion();
  const here = useStore((s) => s.threads);
  const all = away ? away.threads : here;
  const onScreenId = useStore((s) => (away || (TAB_ROW && s.mainPage) ? null : s.selectedThreadId));
  const unread = useStore((s) => s.unread);
  const pendingHere = useStore((s) => s.pendingPermissions);
  const pending = away ? away.asks ?? [] : pendingHere;
  const [renaming, setRenaming] = useState<string | null>(null);
  const shown = useMemo(() => sidebarRows(all, bot), [all, bot]);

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
          {shown.map(({ thread: t }) => {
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
 * place. Its end says where it stands, else when it was last active.
 */
function ThreadRow({ t, state, renaming, onRename, onRenamed, awayKey, archivable }: {
  t: Thread; state: RowState;
  /** it may be archived: the bot keeps a main chat (its list groups) and this isn't it */
  archivable: boolean;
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
  const open = () => (awayKey ? void openOnComputer(awayKey, { threadId: t.id }) : void openThread(t.id));
  const items = threadMenuItems({
    unread: state.unread,
    onScreen: state.onScreen,
    archive: !archivable || isGoing(t) ? undefined : t.archivedAt ? 'unarchive' : 'archive',
    on: {
      open,
      rename: onRename,
      markRead: () => ui.markRead(t.id),
      markUnread: () => ui.markUnread(t.id),
      archive: () => there(() => call('threads.archive', { id: t.id, archived: !t.archivedAt })),
      remove: () => there(() => deleteThread(t.id)),
    },
  });
  return (
    <div className="group/thread ab-within relative" onContextMenu={contextMenu(items)}>
      <button
        type="button"
        aria-current={state.onScreen || undefined}
        onClick={open}
        title={title}
        className={cn(ROW, state.onScreen ? ROW_ON : 'transition-[background-color] duration-[120ms] ease-[var(--ease-t3)] motion-reduce:transition-none group-hover/thread:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]')}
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
        <span className="flex shrink-0 items-center text-note tabular-nums text-muted/80 transition-opacity group-focus-within/thread:opacity-0 group-hover/thread:opacity-0 group-data-expanded/thread:opacity-0">
          {t.held ? <LimitChip held={t.held} /> : markOf(state) ? <StatusMark mark={markOf(state)} /> : timeAgo(threadActiveAt(t))}
        </span>
      </button>
      <span className="pointer-events-none absolute top-1/2 end-1 flex -translate-y-1/2 opacity-0 transition-opacity group-hover/thread:pointer-events-auto group-hover/thread:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 ab-within data-expanded:opacity-100">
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
