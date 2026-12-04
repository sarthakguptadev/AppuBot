import { tn, useT } from '../../lib/i18n';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion, type Transition } from 'motion/react';
import { botThreads, threadActiveAt, type Bot, type Thread } from '@appubot/protocol';
import { threadTitle, timeAgo } from '@appubot/chat-core';
import { MoreHorizontal, Pencil, SquarePen, Star, Trash2 } from '../ui/icons';
import { Button, Icon, Menu, Spinner, cn } from '../ui';
import { deleteThread, openThread, renameThread, startThread } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { upsertThreads, useStore } from '../../lib/store';

/** threads an expanded bot shows at first, and how many more each "Show more" adds */
const THREADS_SHOWN = 5;
const THREADS_MORE = 10;

const SPRING: Transition = { type: 'spring', stiffness: 520, damping: 42, mass: 0.8 };
const STILL: Transition = { duration: 0 };
/**
 * Plain indented rows: their fill starts 10px before the bot's name (54px in: the row's 8px inset, the 36px avatar,
 * the 10px gap) so the titles line up with it. Rows hover quieter than the bot row's own fill; the open one has the
 * darker fill.
 */
const ROW = 'no-drag flex h-[30px] w-full min-w-0 items-center gap-2 squircle rounded-row pe-2 ps-2.5 text-start text-ui leading-normal outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]';
const ROW_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]';

type RowState = { onScreen: boolean; unread: boolean; waiting: boolean; working: boolean };

/** Where a thread (or, on a closed bot's row, the busiest of its threads) stands, strongest first. */
export type ThreadMark = 'waiting' | 'working' | 'unread' | null;
const markOf = (s: Omit<RowState, 'onScreen'>): ThreadMark => (s.waiting ? 'waiting' : s.working ? 'working' : s.unread ? 'unread' : null);

/** A small mark at the end of a row: the attention colour while it waits on you, turning while it works, blue when unread. */
export function StatusMark({ mark }: { mark: ThreadMark }) {
  const tr = useT();
  if (mark === 'working') return <span role="img" aria-label={tr('shared.roster.working')} className="grid size-[11px] shrink-0 place-items-center"><Spinner size={11} className="text-fg-2" /></span>;
  if (mark === 'waiting') return <span role="img" aria-label={tr('sidebar.needsYou')} className="size-[7px] shrink-0 rounded-full bg-attention" />;
  if (mark === 'unread') return <span role="img" aria-label={tr('sidebar.unread')} className="size-[7px] shrink-0 rounded-full bg-unread" />;
  return null;
}

/**
 * A bot's threads, opening under its row: the latest activity first, each ending in where it stands (waiting on you,
 * working, unread) or else when it was last active; its main thread (`mainId`) says Main with a star instead. Then
 * "Show more" while there are more. The open thread always shows, however far down it is. Opening it brings the
 * bot's whole list in (the snapshot carries 200 threads in all).
 */
export function BotThreads({ bot, mainId }: { bot: Bot; mainId: string | undefined }) {
  const tr = useT();
  const reduced = !!useReducedMotion();
  const all = useStore((s) => s.threads);
  const onScreenId = useStore((s) => s.selectedThreadId);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pendingPermissions);
  const threads = useMemo(() => botThreads(all, bot.id), [all, bot.id]);
  const [shown, setShown] = useState(THREADS_SHOWN);
  /** rows from here on came with the last "Show more": they come in one after another */
  const [arrivedFrom, setArrivedFrom] = useState(0);
  const [renaming, setRenaming] = useState<string | null>(null);
  const visible = Math.max(shown, threads.findIndex((t) => t.id === onScreenId) + 1);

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
        <AnimatePresence>
          {threads.slice(0, visible).map((t, i) => {
            const delay = Math.max(0, Math.min(i - arrivedFrom, 9)) * 0.028;
            return (
              <motion.li
                key={t.id}
                data-thread-id={t.id}
                layout={reduced ? false : 'position'}
                initial={reduced ? false : { opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={reduced ? STILL : { ...SPRING, opacity: { duration: 0.18, delay }, y: { ...SPRING, delay } }}
                className="relative"
              >
                <ThreadRow
                  t={t} main={t.id === mainId}
                  state={{
                    onScreen: t.id === onScreenId,
                    unread: !!unread[t.id],
                    waiting: t.status === 'waiting' || pending.some((p) => p.threadId === t.id),
                    working: t.status === 'running',
                  }}
                  renaming={renaming === t.id} onRename={() => setRenaming(t.id)} onRenamed={() => setRenaming(null)}
                />
              </motion.li>
            );
          })}
        </AnimatePresence>
        {threads.length > visible ? (
          <motion.li layout={reduced ? false : 'position'} transition={reduced ? STILL : SPRING}>
            <button
              type="button"
              onClick={() => { setArrivedFrom(visible); setShown(visible + THREADS_MORE); }}
              className={cn(ROW, ROW_HOVER, 'h-7 text-muted/80 hover:text-fg-2')}
            >
              {tn('nav.botThreads.more', Math.min(THREADS_MORE, threads.length - visible))}
            </button>
          </motion.li>
        ) : null}
      </ul>
    </motion.div>
  );
}

/**
 * A thread under its bot: opens on click; its actions under the pointer and on right-click; Rename edits the title in
 * place. Its end says Main, with a star, on the bot's main thread; on the others, where it stands, else when it was last
 * active.
 */
function ThreadRow({ t, state, main, renaming, onRename, onRenamed }: {
  t: Thread; state: RowState; main: boolean;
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
        className={cn(ROW, state.onScreen ? ROW_ON : ROW_HOVER)}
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
        <span className={cn('flex shrink-0 items-center gap-1 text-note transition-opacity group-focus-within/thread:opacity-0 group-hover/thread:opacity-0', main ? (state.onScreen ? 'text-fg-2' : 'text-muted') : 'tabular-nums text-muted/80')}>
          {main ? <><Icon icon={Star} size={12} className="[&_path]:fill-current" />{tr('nav.botThreads.main')}</> : markOf(state) ? <StatusMark mark={markOf(state)} /> : timeAgo(threadActiveAt(t))}
        </span>
      </button>
      <span className="pointer-events-none absolute top-1/2 end-1 -translate-y-1/2 opacity-0 transition-opacity group-hover/thread:pointer-events-auto group-hover/thread:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        <Menu
          trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={MoreHorizontal} aria-label={tr('sidebar.actions', { name: title })} data-thread-actions />}
          items={[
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
