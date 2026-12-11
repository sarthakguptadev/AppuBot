/**
 * The Threads page's reading panel: the thread a row opened, at the page's right. Its header has the thread's mark (its
 * state on hover) and title, Archive (Restore once archived; off while it works), Open in chat (out of Archived first)
 * and ✕; under it the thread as the chat draws it, its approvals
 * and a box to answer in it (Stop while it works). Its left edge drags to resize it (kept for this install); Esc
 * closes it. Opening grows it in from the edge, another row swaps what it shows with a small slide.
 */
import { useCallback, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { threadTitle } from '@appubot/chat-core';
import type { Bot, PermissionRequest, Thread } from '@appubot/protocol';
import { Icon, Tooltip, cn, isDialogOpen } from '../../components/ui';
import { Archive, MessageSquare, Unarchive, X } from '../../components/ui/icons';
import { ApprovalBar } from '../chat/ApprovalBar';
import { Composer } from '../chat/Composer';
import { Transcript } from '../chat/Transcript';
import { call, loadConversation, openThread, sendMessage } from '../../lib/actions';
import { useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { boardGroup, boardStatus } from './board';
import { TaskGlyph } from './TaskGlyph';
import { statusText } from './status';
import { PANEL_MIN, clampPanel } from './panelSize';

const NONE: PermissionRequest[] = [];
const OPEN = { duration: 0.24, ease: [0.23, 1, 0.32, 1] as const };
const CLOSE = { duration: 0.2, ease: [0.5, 0, 0.75, 1] as const };

/** a header button: a 28px circle with a light fill under the pointer, the darker one pressed */
const HEAD_BUTTON = 'flex size-7 shrink-0 items-center justify-center rounded-full text-muted outline-none hover:bg-[var(--threads-hover)] hover:text-fg active:bg-[var(--threads-active)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';

/** an archived thread comes out of Archived before its chat opens */
async function openInChat(thread: Thread, archived: boolean, failed: string): Promise<void> {
  if (archived && !(await call('threads.archive', { id: thread.id, archived: false }, { errorTitle: failed }))) return;
  void openThread(thread.id);
}

function PanelBody({ thread, bot }: { thread: Thread; bot: Bot | undefined }) {
  const t = useT();
  const all = useStore((s) => s.pendingPermissions);
  const docked = useMemo(() => { const mine = all.filter((p) => p.threadId === thread.id); return mine.length ? mine : NONE; }, [all, thread.id]);
  const conn = useStore((s) => s.conn);
  const lastId = useStore((s) => { const c = s.convo[thread.id]; return c?.ids[c.ids.length - 1]; });

  useEffect(() => { if (conn === 'connected') void loadConversation(thread.id); }, [thread.id, conn]);
  // read while it shows, only with the window in front
  useEffect(() => {
    const read = () => { if (document.hasFocus()) ui.markRead(thread.id); };
    read();
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [thread.id, lastId]);

  const send = useCallback(async (text: string, images: { mimeType: string; data: string }[], files?: File[]) => {
    return sendMessage(thread.botId, thread.id, text, images, files?.length ? { blobs: files } : {});
  }, [thread.botId, thread.id]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {bot ? <Transcript key={thread.id} threadId={thread.id} botName={bot.name} cwd={thread.cwd || bot.workspace} /> : <div className="flex-1" />}
      <div className="relative shrink-0 px-3 pb-3">
        <AnimatePresence initial={false}>
          {docked.length && bot ? <ApprovalBar key="approval" requests={docked} botName={bot.name} /> : null}
        </AnimatePresence>
        <Composer
          key={thread.id}
          thread={thread}
          bot={bot}
          draftKey={`thread:${thread.id}`}
          placeholder={bot ? t('threads.reply', { name: bot.name }) : undefined}
          onSend={send}
          docked={docked.length > 0}
          autoFocus={false}
        />
      </div>
    </div>
  );
}

export function ThreadPanel({ thread, bot, width, onWidth, onClose, pageWidth }: {
  thread: Thread | undefined; bot: Bot | undefined; width: number; onWidth: (w: number) => void; onClose: () => void; pageWidth: number;
}) {
  const t = useT();
  const reduce = useReducedMotion();
  const resizing = useRef(false);
  const approvals = useStore((s) => s.pendingPermissions);
  const status = thread ? boardStatus(thread, new Set(approvals.map((p) => p.threadId))) : 'queued';
  const archived = thread ? boardGroup(thread, status) === 'archived' : false;
  const going = thread ? status === 'working' || status === 'queued' || status === 'blocked' || status === 'approval' || status === 'waiting' : false;

  // Esc closes it, unless a dialog or menu is over it or an approval takes Esc as its answer
  const hasApproval = !!thread && approvals.some((p) => p.threadId === thread.id);
  useEffect(() => {
    if (!thread) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || isDialogOpen() || hasApproval) return;
      if (document.querySelector('[role="menu"], [role="listbox"]')) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [thread, hasApproval, onClose]);

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    resizing.current = true;
    const x0 = e.clientX;
    const w0 = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => onWidth(clampPanel(w0 + (x0 - ev.clientX), pageWidth));
    const up = () => { resizing.current = false; el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const shown = clampPanel(width, pageWidth);
  return (
    <AnimatePresence initial={false}>
      {thread ? (
        <motion.aside
          key="panel"
          aria-label={threadTitle(thread)}
          initial={reduce ? false : { width: 0, opacity: 0.6 }}
          animate={{ width: shown, opacity: 1, transition: reduce || resizing.current ? { duration: 0 } : OPEN }}
          exit={reduce ? { width: 0, transition: { duration: 0 } } : { width: 0, opacity: 0.6, transition: CLOSE }}
          className="threads-panel relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-s border-[var(--page-edge)]"
          data-threads-panel
        >
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t('threads.resize')}
            aria-valuemin={PANEL_MIN}
            aria-valuenow={Math.round(shown)}
            tabIndex={0}
            onPointerDown={startResize}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') { e.preventDefault(); onWidth(clampPanel(shown + 16, pageWidth)); }
              if (e.key === 'ArrowRight') { e.preventDefault(); onWidth(clampPanel(shown - 16, pageWidth)); }
            }}
            className="absolute inset-y-0 start-0 z-10 w-1.5 -translate-x-1/2 cursor-col-resize outline-none focus-visible:bg-[var(--ab-ring)]"
          />
          <div style={{ width: shown }} className="flex h-full min-h-0 flex-col">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.div
                key={thread.id}
                initial={reduce ? false : { opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
                transition={{ duration: reduce ? 0 : 0.16, ease: 'easeOut' }}
                className="flex min-h-0 flex-1 flex-col"
              >
                <header className="flex h-10 shrink-0 items-center gap-2 ps-3 pe-2">
                  <Tooltip label={statusText(status)}>
                    <span role="img" aria-label={statusText(status)} className="flex shrink-0"><TaskGlyph status={status} /></span>
                  </Tooltip>
                  <h2 className="min-w-0 flex-1 truncate text-copy font-semibold text-fg" title={threadTitle(thread)}>{threadTitle(thread)}</h2>
                  <Tooltip label={archived ? t('chat.thread.unarchive') : t('chat.thread.archive')}>
                    <button
                      type="button"
                      aria-label={archived ? t('chat.thread.unarchive') : t('chat.thread.archive')}
                      disabled={going}
                      onClick={() => void call('threads.archive', { id: thread.id, archived: !archived }, { errorTitle: archived ? t('threads.restoreFailed') : t('threads.archiveFailed') })}
                      className={cn(HEAD_BUTTON, 'disabled:pointer-events-none disabled:opacity-40')}
                    >
                      <Icon icon={archived ? Unarchive : Archive} size={16} />
                    </button>
                  </Tooltip>
                  <Tooltip label={t('routines.row.openInChat')}>
                    <button type="button" aria-label={t('routines.row.openInChat')} onClick={() => void openInChat(thread, archived, t('threads.restoreFailed'))} className={HEAD_BUTTON}>
                      <Icon icon={MessageSquare} size={16} />
                    </button>
                  </Tooltip>
                  <Tooltip label={t('common.close')}>
                    <button type="button" aria-label={t('common.close')} onClick={onClose} className={cn(HEAD_BUTTON)}>
                      <Icon icon={X} size={15} />
                    </button>
                  </Tooltip>
                </header>
                <PanelBody thread={thread} bot={bot} />
              </motion.div>
            </AnimatePresence>
          </div>
        </motion.aside>
      ) : null}
    </AnimatePresence>
  );
}
