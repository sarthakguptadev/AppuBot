/**
 * Threads: one board of every bot's side threads, the work handed off that runs beside the chats. A box at the top
 * starts one with a chosen bot (starts.ts: a few seconds to undo, or to give it to another bot); under it the threads
 * in the groups that say what each needs (board.ts). The box stays at the top while the rows scroll under it. A row
 * opens its thread in the reading panel at the right (ThreadPanel.tsx); the same row again closes it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { liveStepLabel, threadTitle } from '@appubot/chat-core';
import type { Bot } from '@appubot/protocol';
import { PageFrame } from '../../components/layout/PageHeader';
import { BotAvatar, Button, Icon, Tooltip, cn } from '../../components/ui';
import { AlertCircle, X } from '../../components/ui/icons';
import { Composer } from '../chat/Composer';
import { rpc } from '../../lib/gateway';
import { t as tr, useT } from '../../lib/i18n';
import { getState, upsertThreads, useStore } from '../../lib/store';
import { ARCHIVED_SHOWN, boardRows, statusTone, type BoardGroup, type BoardRow, type BoardStatus } from './board';
import { BotPick } from './BotPick';
import { TaskGlyph } from './TaskGlyph';
import { ThreadPanel } from './ThreadPanel';
import { ThreadsEmpty } from './ThreadsEmpty';
import { loadPanelWidth, savePanelWidth } from './panelSize';
import { START_DRAFT, commitStart, dismissStartError, dismissTook, isPendingId, pendingThread, queueStart, reassignStart, undoStart, useStarts } from './starts';
import './threads.css';

const BOT_KEY = 'appubot.threads.bot';
/** what the side threads list fetches when the page opens (the hello holds the live ones and the newest ended) */
const LIST_LIMIT = 500;

const GROUP_LABEL: Record<BoardGroup, () => string> = {
  needs: () => tr('sidebar.needsYou'),
  working: () => tr('threads.group.working'),
  waiting: () => tr('threads.group.waiting'),
  archived: () => tr('chat.threads.archived'),
};

function statusText(status: BoardStatus, live: string | undefined): string {
  switch (status) {
    case 'working': return live ?? tr('threads.status.working');
    case 'approval': return tr('threads.status.approval');
    case 'waiting': return tr('threads.status.waiting');
    case 'blocked': return tr('threads.status.blocked');
    case 'queued': return tr('sidebar.task.queued');
    case 'done': return tr('threads.status.done');
    case 'failed': return tr('sidebar.task.failed');
    case 'stopped': return tr('sidebar.task.stopped');
  }
}

const TONE: Record<ReturnType<typeof statusTone>, string> = {
  working: 'text-fg-2', attention: 'text-accent', danger: 'text-danger', quiet: 'text-muted',
};

/** the bot new threads go to: the last one picked here while it still is one, else the bot on screen, else the first */
function useStartBot(bots: readonly Bot[]): [Bot | undefined, (id: string) => void] {
  const selected = useStore((s) => s.selectedBotId);
  const [id, setId] = useState<string | null>(() => { try { return localStorage.getItem(BOT_KEY); } catch { return null; } });
  const bot = bots.find((b) => b.id === id) ?? bots.find((b) => b.id === selected) ?? bots[0];
  const pick = useCallback((next: string) => { setId(next); try { localStorage.setItem(BOT_KEY, next); } catch { /* not kept */ } }, []);
  return [bot, pick];
}

/** open a start still waiting: it goes now, and its thread opens once it is there */
async function openStart(open: (id: string) => void): Promise<void> {
  const id = await commitStart();
  if (id) open(id);
}

function Row({ row, bot, flash, selected, onToggle }: { row: BoardRow; bot: Bot | undefined; flash: boolean; selected: boolean; onToggle: (id: string) => void }) {
  const t = useT();
  const th = row.thread;
  const pending = isPendingId(th.id);
  const live = useStore((s) => {
    if (row.status !== 'working') return undefined;
    const c = s.convo[th.id];
    const last = c ? c.byId[c.ids[c.ids.length - 1] ?? ''] : undefined;
    return last && last.role !== 'user' ? liveStepLabel(last.parts) : undefined;
  });
  const title = threadTitle(th);
  const status = statusText(row.status, live);
  const open = () => { if (pending) void openStart(onToggle); else onToggle(th.id); };
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={open}
      aria-label={t('threads.row', { title, bot: bot?.name ?? '', status })}
      data-thread-row={th.id}
      className={cn(
        'threads-row squircle flex h-9 w-full min-w-0 items-center gap-3 rounded-[8px] px-2 text-start text-copy outline-none',
        'hover:bg-[var(--threads-hover)] active:bg-[var(--threads-active)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]',
        row.group === 'archived' && !selected && 'opacity-55',
        selected || pending ? 'bg-[var(--threads-active)]' : flash && 'threads-flash',
      )}
    >
      <TaskGlyph status={row.status} />
      <span className="min-w-0 flex-1 truncate text-fg-2" title={title}>{title}</span>
      <span className={cn('max-w-[45%] shrink truncate text-ui', TONE[statusTone(row.status, row.group === 'archived')])}>{status}</span>
      {bot ? <BotAvatar bot={bot} size={18} still /> : <span className="size-[18px] shrink-0" />}
    </button>
  );
}

function Group({ group, rows, bots, flash, openId, onToggle }: {
  group: BoardGroup; rows: BoardRow[]; bots: ReadonlyMap<string, Bot>; flash: string | null; openId: string | null; onToggle: (id: string) => void;
}) {
  const t = useT();
  const [all, setAll] = useState(false);
  const folds = group === 'archived' && rows.length > ARCHIVED_SHOWN;
  const shown = folds && !all ? rows.slice(0, ARCHIVED_SHOWN) : rows;
  return (
    <section aria-label={GROUP_LABEL[group]()} className="flex flex-col gap-0.5">
      <h2 className="flex items-center gap-1.5 px-2 py-1 text-ui text-muted">
        <span className="font-medium">{GROUP_LABEL[group]()}</span>
        <span className="tabular-nums">{rows.length}</span>
      </h2>
      {shown.map((r) => <Row key={r.thread.id} row={r} bot={bots.get(r.thread.botId)} flash={flash === r.thread.id} selected={openId === r.thread.id} onToggle={onToggle} />)}
      {folds ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
          className="me-auto rounded-full px-2 py-1 text-ui text-muted outline-none hover:text-fg-2 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
        >
          {all ? t('threads.showLess') : t('threads.showAll', { count: rows.length })}
        </button>
      ) : null}
    </section>
  );
}

/** the line under the box naming the start: its bot (still changeable while it waits), its title, then Undo, Open and ✕ */
function TookLine({ bots, onOpen }: { bots: readonly Bot[]; onOpen: (id: string) => void }) {
  const t = useT();
  const took = useStarts((s) => s.took);
  const waiting = useStarts((s) => !!s.pending && s.pending.id === s.took?.key);
  const reduce = useReducedMotion();
  const bot = bots.find((b) => b.id === took?.botId);
  return (
    <div aria-live="polite" className="min-h-0">
      <AnimatePresence initial={false}>
        {took ? (
          <motion.div
            key={took.key}
            initial={reduce ? false : { opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.24, ease: 'easeOut' }}
            className="mb-3 flex h-7 min-w-0 items-center gap-2 ps-1 text-ui text-fg-2"
          >
            {waiting ? (
              <BotPick compact bots={bots} bot={bot} onPick={reassignStart} />
            ) : (
              <span className="flex min-w-0 shrink-0 items-center gap-1.5 px-1">
                {bot ? <BotAvatar bot={bot} size={18} still /> : null}
                <span className="truncate font-medium text-fg">{bot?.name}</span>
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{t('threads.took', { title: took.title })}</span>
            {waiting ? <Button size="xs" variant="ghost" onClick={undoStart}>{t('threads.undo')}</Button> : null}
            <Button
              size="xs" variant="ghost"
              onClick={() => { if (waiting) void openStart(onOpen); else if (took.threadId) onOpen(took.threadId); }}
            >
              {t('threads.open')}
            </Button>
            <Tooltip label={t('threads.dismiss')}>
              <button type="button" aria-label={t('threads.dismiss')} onClick={dismissTook} className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted outline-none hover:bg-[var(--threads-hover)] hover:text-fg active:bg-[var(--threads-active)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]">
                <Icon icon={X} size={13} />
              </button>
            </Tooltip>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function StartError() {
  const t = useT();
  const error = useStarts((s) => s.error);
  if (!error) return null;
  return (
    <div role="alert" className="squircle mb-2 flex min-w-0 items-start gap-2.5 rounded-[12px] bg-danger-soft px-3 py-2.5 text-ui">
      <Icon icon={AlertCircle} size={15} className="mt-px shrink-0 text-danger" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-danger">{t('threads.startFailed')}</p>
        <p className="text-fg-2">{error}</p>
      </div>
      <button type="button" aria-label={t('threads.dismiss')} onClick={dismissStartError} className="flex size-5 shrink-0 items-center justify-center rounded-full text-muted outline-none hover:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]">
        <Icon icon={X} size={12} />
      </button>
    </div>
  );
}

export function ThreadsPage() {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const byId = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const threads = useStore((s) => s.threads);
  const approvals = useStore((s) => s.pendingPermissions);
  const conn = useStore((s) => s.conn);
  const pending = useStarts((s) => s.pending);
  const flash = useStarts((s) => s.flash);
  const restore = useStarts((s) => s.restore);
  const [bot, pickBot] = useStartBot(bots);
  const [openId, setOpenId] = useState<string | null>(null);
  const toggle = useCallback((id: string) => setOpenId((cur) => (cur === id ? null : id)), []);
  const show = useCallback((id: string) => setOpenId(id), []);
  const close = useCallback(() => setOpenId(null), []);
  const opened = useMemo(() => threads.find((x) => x.id === openId), [threads, openId]);
  // a thread deleted while open closes its panel
  useEffect(() => { if (openId && !threads.some((x) => x.id === openId)) setOpenId(null); }, [openId, threads]);
  const [panelWidth, setPanelWidth] = useState(loadPanelWidth);
  const onWidth = useCallback((w: number) => { setPanelWidth(w); savePanelWidth(w); }, []);
  const row = useRef<HTMLDivElement>(null);
  const [pageWidth, setPageWidth] = useState(1200);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setPageWidth(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // the ended side threads past the hello's newest, once a connection is up; the page says it is empty only after
  const [listed, setListed] = useState(false);
  useEffect(() => {
    if (conn !== 'connected') return;
    void rpc('threads.list', { side: true, limit: LIST_LIMIT }).then((l) => upsertThreads(l.filter((x) => !!x.task))).catch(() => undefined).finally(() => setListed(true));
  }, [conn]);

  // undo: what was typed and its bot back in the box
  useEffect(() => {
    if (!restore) return;
    pickBot(restore.botId);
  }, [restore, pickBot]);

  const groups = useMemo(() => {
    const waitingOn = new Set(approvals.map((p) => p.threadId));
    return boardRows(pending ? [...threads, pendingThread(pending)] : threads, waitingOn);
  }, [threads, approvals, pending]);

  const empty = listed && groups.length === 0;

  // the box marks itself stuck once rows scroll under it
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setStuck(!e!.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [empty]);

  // leaving the page sends a start still waiting
  useEffect(() => () => { void commitStart(); }, []);

  const send = useCallback(async (text: string) => {
    if (!bot) return false;
    const names = getState().bots.map((b) => b.name);
    return queueStart(bot.id, text, names);
  }, [bot]);

  const box = (
    <>
      <StartError />
      <Composer
        key={`start-${restore?.n ?? 0}`}
        bot={bot}
        draftKey={START_DRAFT}
        placeholder={t('threads.placeholder')}
        onSend={send}
        lead={<BotPick bots={bots} bot={bot} onPick={pickBot} />}
      />
    </>
  );

  return (
    <PageFrame title={t('threads.title')}>
      <div ref={row} className="threads-page flex min-h-0 flex-1">
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        {empty ? <ThreadsEmpty bots={bots} box={box} /> : (
        <div className="mx-auto flex w-full max-w-[624px] flex-col gap-1 px-6 pt-6 pb-8">
          <div ref={sentinel} aria-hidden className="-mb-1 h-0" />
          <div data-stuck={stuck ? '' : undefined} className="threads-box sticky top-0 z-10 -mx-2 mb-2 px-2 pt-1">
            {box}
          </div>
          <TookLine bots={bots} onOpen={show} />
          <div className="flex flex-col gap-4">
            {groups.map((g) => <Group key={g.group} group={g.group} rows={g.rows} bots={byId} flash={flash} openId={openId} onToggle={toggle} />)}
          </div>
        </div>
        )}
      </div>
      <ThreadPanel thread={opened} bot={opened ? byId.get(opened.botId) : undefined} width={panelWidth} onWidth={onWidth} onClose={close} pageWidth={pageWidth} />
      </div>
    </PageFrame>
  );
}
