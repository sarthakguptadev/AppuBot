// The bot chat's header: the top bar every page has (PageTop), on the window's colour over the chat's rounded panel.
// Back and forward lead it, then the bot in the tab joined to the chat (its avatar and name; no thread beside it since
// 2026-11-17, the owner's "no threads display on top"): it opens and closes the side panel, whose first tab lists the
// bot's threads, and a dot on it says a reply waits in another of them. New thread is ⌘N, the palette and that tab. At
// the end, a side thread's way back to its chat and the bot's live browser. The group room's header is the same bar
// (GroupView).
import { useEffect, useState, type FocusEvent } from 'react';
import type { Bot, Thread } from '@appubot/protocol';
import { threadTitle } from '@appubot/chat-core';
import { BotAvatar, Icon, TitleTag, Tooltip, contextMenu } from '../../components/ui';
import { PageHistoryNav, PageTop } from '../../components/layout/PageHeader';
import { headerMenuItems } from './chatMenus';
import { openFind } from './ThreadSearch';
import { ChevronLeft, ChevronRight, GlobeSimple } from '../../components/ui/icons';
import { openBotDetails, openThread, setPinned } from '../../lib/actions';
import { setState, ui, useStore } from '../../lib/store';
import { useWorkKind, useWorkMood } from '../../lib/workMood';
import { playBotAct } from '../../lib/botActs';
import { useT } from '../../lib/i18n';

/**
 * under the pointer or keyboard focus a chevron follows the name (18px, muted) and the avatar looks up toward it; at rest
 * neither. Its slot opens from nothing to 17.5px (the gap before it taken back) as the chevron fades in where it ends up,
 * the tab growing with it; with reduced motion it snaps.
 */
export const CRUMB_CHEVRON_SLOT = 'relative -ms-2 h-[18px] w-0 shrink-0 transition-[width] duration-200 ease-out motion-reduce:transition-none group-hover/crumb:w-[17.5px] group-focus-visible/crumb:w-[17.5px]';
/** the chevron in its slot */
export const CRUMB_CHEVRON = 'pointer-events-none absolute start-1 top-0 text-muted opacity-0 transition-opacity duration-200 ease-out motion-reduce:transition-none group-hover/crumb:opacity-100 group-focus-visible/crumb:opacity-100 rtl:-scale-x-100';
/** where the avatar looks while the chevron shows: up and toward it */
const GLANCE: readonly [number, number] = [1, -1];
const GLANCE_RTL: readonly [number, number] = [-1, -1];
export function ChatHeader({ bot, thread }: { bot: Bot; thread: Thread | undefined }) {
  const t = useT();
  const panelOpen = useStore((s) => s.rightOpen);
  // the thread on screen's state
  const needsYou = useStore((s) => !!thread && (thread.status === 'waiting' || s.pendingPermissions.some((p) => p.threadId === thread.id)));
  const work = useWorkMood(bot.id, thread?.id);
  const kind = useWorkKind(bot.id, thread?.id);
  // its chat opens: the bot waves
  const threadId = thread?.id;
  useEffect(() => { if (threadId) playBotAct(bot.id, 'wave'); }, [threadId]);
  // under the pointer or keyboard focus (the chevron's own states, below): the avatar glances toward the chevron
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const onFocus = (e: FocusEvent<HTMLButtonElement>) => setFocused(e.currentTarget.matches(':focus-visible'));
  // the bot's own browser is running: one press opens its live view (the side panel's Browser tab)
  const browsing = useStore((s) => !!s.computer?.browsers?.some((b) => b.botId === bot.id) && !(s.rightOpen && s.rightTab === 'browser'));
  // a bot with a main thread: its threads carry their own marks in the lists, so none dots its header
  const othersUnread = useStore((s) => !bot.mainThreadId && s.threads.some((t) => t.botId === bot.id && t.id !== thread?.id && !!s.unread[t.id]));
  /** a reply waits in one of the bot's other threads */
  const unreadDot = othersUnread ? <span role="img" aria-label={t('chat.header.unreadElsewhere')} className="ab-dot size-1.5 shrink-0 rounded-full bg-unread" /> : null;
  const actions = thread?.task || browsing ? (
    <>
      {thread?.task ? <ParentLink thread={thread} /> : null}
      {browsing ? (
        <Tooltip label={t('nav.panel.browser')} side="bottom">
          <button type="button" aria-label={t('nav.panel.browser')} className="page-top-icon relative" onClick={() => ui.openRight('browser')}>
            <Icon icon={GlobeSimple} size={17} />
            <span aria-hidden className="absolute end-1 top-1 size-1.5 rounded-full bg-accent" />
          </button>
        </Tooltip>
      ) : null}
    </>
  ) : null;

  return (
    <PageTop
      title={bot.name}
      lead={<PageHistoryNav />}
      actions={actions}
      tabs={
        // the bot opens the side panel on its first tab (its threads; its settings are the next one) and closes it again
        <Tooltip label={panelOpen ? t('chat.header.hideDetails') : t('chat.header.botDetails')} side="bottom">
          <button
            type="button"
            data-joined=""
            onClick={() => (panelOpen ? setState({ rightOpen: false }) : ui.openRight('threads'))}
            onContextMenu={contextMenu(headerMenuItems({
              pinned: !!bot.pinned,
              on: {
                threads: () => ui.openRight('threads'),
                settings: () => openBotDetails(bot.id),
                rename: () => ui.openModal({ kind: 'rename-bot', botId: bot.id }),
                pin: () => void setPinned(bot, !bot.pinned),
                find: openFind,
                copyId: () => void navigator.clipboard.writeText(bot.id),
              },
            }))}
            aria-label={t('chat.header.detailsOf', { name: bot.name })}
            aria-expanded={panelOpen}
            onPointerEnter={() => setHovered(true)}
            onPointerLeave={() => setHovered(false)}
            onFocus={onFocus}
            onBlur={() => setFocused(false)}
            className="page-tab group/crumb"
          >
            <span className="page-tab-shape" aria-hidden />
            <BotAvatar
              bot={bot}
              size={20}
              compact
              mood={needsYou ? 'needs-you' : work ?? 'rest'}
              work={kind}
              glance={hovered || focused ? (document.documentElement.dir === 'rtl' ? GLANCE_RTL : GLANCE) : null}
              className="ab-bot-calm"
            />
            <span className="page-tab-title max-w-[16rem]">{bot.name}</span>
            <TitleTag title={bot.title} />
            {unreadDot}
            <span aria-hidden className={CRUMB_CHEVRON_SLOT}>
              <Icon icon={ChevronRight} size={18} className={CRUMB_CHEVRON} />
            </span>
          </button>
        </Tooltip>
      }
    />
  );
}

/** A side thread's way back to the chat it came from, at the bar's end: the chat's name after a back chevron. */
export function ParentLink({ thread }: { thread: Thread }) {
  const t = useT();
  const parentId = thread.task?.parentId;
  const parent = useStore((s) => (parentId ? s.threads.find((x) => x.id === parentId) : undefined));
  if (!parentId) return null;
  const title = parent ? threadTitle(parent) : t('common.back');
  return (
    <button type="button" data-parent-link onClick={() => void openThread(parentId)} title={title} className="page-top-btn min-w-0">
      <Icon icon={ChevronLeft} size={15} className="shrink-0 text-muted" data-rtl-mirror />
      <span className="max-w-[14rem] truncate">{title}</span>
    </button>
  );
}
