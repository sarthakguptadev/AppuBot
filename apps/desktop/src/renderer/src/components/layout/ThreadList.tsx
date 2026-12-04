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
/** the sidebar's own colour, around a node so the rail stops short of it */
const MASK = 'var(--ab-coat-solid,var(--ab-bg))';
const RING = { boxShadow: `0 0 0 2px ${MASK}` };

/**
 * A hairline drops from the bot's avatar (its centre: the row's 8px inset + half the 36px avatar) and the titles line
 * up with the bot's name (54px in). Rows hover inside the line, quieter than the bot row's own fill; the open one has
 * the darker fill.
 */
const ROW = 'no-drag ms-1.5 flex h-[30px] w-[calc(100%-6px)] min-w-0 items-center gap-2 squircle rounded-row pe-2 ps-[21px] text-start text-ui leading-normal outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]';
const ROW_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]';

type RowState = { onScreen: boolean; unread: boolean; waiting: boolean; working: boolean };

/**
 * A bot's threads, opening under its row: the latest activity first, each with when it was last active (its main
 * thread, `mainId`, marked Main instead) and, on the rail beside it, where it stands (working, waiting on you, unread);
 * then "Show more" while there are more. The open thread always shows, however far down it is. Opening it brings the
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
      <ul className="relative mt-0.5 mb-2 ms-[26px] flex flex-col" aria-label={tr('nav.botThreads', { name: bot.name })}>
        <span aria-hidden className="pointer-events-none absolute inset-y-0 start-0 w-px bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]" />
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
                  t={t} botId={bot.id} reduced={reduced} main={t.id === mainId}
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
 * Where a thread stands, on the rail: a ring at rest, blue when unread, the attention colour while it waits on you,
 * turning while it works. A ring around the open thread's node moves to the next one opened.
 */
function Node({ state, botId, reduced }: { state: RowState; botId: string; reduced: boolean }) {
  const tr = useT();
  return (
    <span className="pointer-events-none absolute top-1/2 start-[-4px] z-[1] grid size-[9px] -translate-y-1/2 place-items-center">
      {state.onScreen ? (
        <motion.span layoutId={`thread-node-${botId}`} transition={reduced ? STILL : SPRING} className="absolute size-[17px] rounded-full border-[1.5px] border-fg" style={{ background: MASK }} />
      ) : null}
      {state.working ? (
        <span role="img" aria-label={tr('shared.roster.working')} className="absolute grid size-[13px] place-items-center rounded-full" style={{ background: MASK }}>
          <Spinner size={11} className="text-fg-2" />
        </span>
      ) : state.waiting ? (
        <>
          {reduced ? null : <span className="absolute size-[9px] animate-ping rounded-full bg-attention/50" />}
          <span role="img" aria-label={tr('sidebar.needsYou')} className="absolute size-[9px] rounded-full bg-attention" style={RING} />
        </>
      ) : state.unread ? (
        <span role="img" aria-label={tr('sidebar.unread')} className="absolute size-[9px] rounded-full bg-unread" style={RING} />
      ) : state.onScreen ? (
        <span className="absolute size-[7px] rounded-full bg-fg" />
      ) : (
        <span className="absolute size-[7px] rounded-full border border-[color-mix(in_srgb,var(--ab-fg)_26%,transparent)]" style={{ background: MASK }} />
      )}
    </span>
  );
}

/**
 * A thread under its bot: opens on click; its actions under the pointer and on right-click; Rename edits the title in
 * place. The bot's main thread says Main, with a star, where the others say when they were last active.
 */
function ThreadRow({ t, state, botId, reduced, main, renaming, onRename, onRenamed }: {
  t: Thread; state: RowState; botId: string; reduced: boolean; main: boolean;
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
      <div className="ms-1.5 flex h-[30px] w-[calc(100%-6px)] items-center ps-[15px]">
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
      <Node state={state} botId={botId} reduced={reduced} />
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
          {main ? <><Icon icon={Star} size={12} className="[&_path]:fill-current" />{tr('nav.botThreads.main')}</> : timeAgo(threadActiveAt(t))}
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
