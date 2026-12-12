// The bot chat header: no bar, a clear drag strip with one capsule in its middle and nothing but the thread's state at
// its right. The capsule is the bot alone (its avatar and name; no thread beside it since 2026-11-17, the owner's "no
// threads display on top"): it opens and closes the side panel, whose first tab lists the bot's threads, and a dot on
// it says a reply waits in another of them. New thread is ⌘N, the palette and that tab. The group room's header is
// the same strip and capsule (GroupView).
import { useEffect, useState, type FocusEvent } from 'react';
import type { Bot, Thread } from '@appubot/protocol';
import { threadTitle } from '@appubot/chat-core';
import { BotAvatar, Button, Icon, TitleTag, Tooltip, cn, contextMenu } from '../../components/ui';
import { headerMenuItems } from './chatMenus';
import { openFind } from './ThreadSearch';
import { ChevronLeft, ChevronRight, GlobeSimple } from '../../components/ui/icons';
import { openBotDetails, openThread, setPinned } from '../../lib/actions';
import { setState, ui, useStore } from '../../lib/store';
import { useWorkKind, useWorkMood } from '../../lib/workMood';
import { playBotAct } from '../../lib/botActs';
import { useT } from '../../lib/i18n';

/**
 * the capsule's one crumb is the capsule's whole face: the raised fill of the sidebar's own controls, a shade deeper
 * under the pointer edge to edge (no ring of the capsule left around it), 40px tall, a pill in the Round look
 */
export const CRUMB = 'ab-edge ab-pill no-drag squircle flex h-10 min-w-0 items-center gap-2 rounded-control-lg bg-surface-2 hover:bg-surface-3 focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
/**
 * The header's strip: three columns, so the capsule sits in the chat's middle whatever is at its right. 64px tall (main's `TOP_STRIP`: the capsule keeps 12px above it, as from the sides) and
 * a drag region like the sidebar's strip beside it; at the window's right edge (no side panel) the buttons keep clear
 * of Windows' and Linux's window buttons (`--wco-right`, set by the caller).
 */
export const HEADER_STRIP = 'app-header drag grid h-16 shrink-0 grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(0,1fr)] items-center gap-2 pe-3 ps-3';
/** The breadcrumb's capsule: the strip's middle column, holding its one crumb. */
export const CRUMB_CAPSULE = 'no-drag flex min-w-0 max-w-full items-center';
/** the crumb's content: an avatar of 24px (the bot, a group's members) and the name in 14px medium, 7.5px before the avatar and 13.5 after the name */
export const CRUMB_LEAD = 'shrink-0 pe-[13.5px] ps-[7.5px]';
/** the name in it */
export const CRUMB_TEXT = 'truncate text-copy font-medium leading-5 text-fg';
/**
 * under the pointer or keyboard focus a chevron follows the name (18px, muted: its stroke 10px after the name and 15px
 * before the capsule's end) and the avatar looks up toward it; at rest neither. Its slot opens from nothing to 17.5px
 * (the gap before it taken back) as the chevron fades in where it ends up, so the capsule grows on both sides and stays
 * centred, the avatar and name sliding over by half; with reduced motion it snaps.
 */
export const CRUMB_CHEVRON_SLOT = 'relative -ms-2 h-[18px] w-0 shrink-0 transition-[width] duration-200 ease-out motion-reduce:transition-none group-hover/crumb:w-[17.5px] group-focus-visible/crumb:w-[17.5px]';
/** the chevron in its slot */
export const CRUMB_CHEVRON = 'pointer-events-none absolute start-1 top-0 text-muted opacity-0 transition-opacity duration-200 ease-out motion-reduce:transition-none group-hover/crumb:opacity-100 group-focus-visible/crumb:opacity-100 rtl:-scale-x-100';
/** keyboard focus gets the hover's fill too */
export const CRUMB_OPENS = 'focus-visible:bg-surface-3';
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

  return (
    <header className={HEADER_STRIP} style={panelOpen ? undefined : { paddingRight: 'calc(12px + var(--wco-right))' }}>
      {/* the left third stays empty, room to drag the window by; a side thread's holds the way back to its chat */}
      {thread?.task ? <ParentLink thread={thread} /> : <span aria-hidden />}
      <div className={CRUMB_CAPSULE}>
      {/* the bot opens the side panel on its first tab (its threads; its settings are the next one) and closes it again */}
      <Tooltip label={panelOpen ? t('chat.header.hideDetails') : t('chat.header.botDetails')}>
        <button
          type="button"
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
          className={cn('group/crumb', CRUMB, CRUMB_LEAD, CRUMB_OPENS)}
        >
          <BotAvatar
            bot={bot}
            size={24}
            compact
            mood={needsYou ? 'needs-you' : work ?? 'rest'}
            work={kind}
            glance={hovered || focused ? (document.documentElement.dir === 'rtl' ? GLANCE_RTL : GLANCE) : null}
            className="ab-bot-calm"
          />
          <span className={cn(CRUMB_TEXT, 'max-w-[16rem]')}>{bot.name}</span>
          <TitleTag title={bot.title} />
          {unreadDot}
          <span aria-hidden className={CRUMB_CHEVRON_SLOT}>
            <Icon icon={ChevronRight} size={18} className={CRUMB_CHEVRON} />
          </span>
        </button>
      </Tooltip>
      </div>
      <div className="flex min-w-0 items-center justify-end gap-2">
        {browsing ? (
          <Tooltip label={t('nav.panel.browser')}>
            <Button size="icon-sm" variant="secondary" icon={GlobeSimple} aria-label={t('nav.panel.browser')} className="no-drag relative shrink-0" onClick={() => ui.openRight('browser')}>
              <span aria-hidden className="absolute end-1.5 top-1.5 size-1.5 rounded-full bg-accent" />
            </Button>
          </Tooltip>
        ) : null}
      </div>
    </header>
  );
}

/** A side thread's header: the chat it came from at the strip's left, a crumb like the bot's that goes back to it. */
export function ParentLink({ thread }: { thread: Thread }) {
  const t = useT();
  const parentId = thread.task?.parentId;
  const parent = useStore((s) => (parentId ? s.threads.find((x) => x.id === parentId) : undefined));
  if (!parentId) return null;
  const title = parent ? threadTitle(parent) : t('common.back');
  return (
    <button type="button" data-parent-link onClick={() => void openThread(parentId)} title={title} className={cn(CRUMB, PARENT_LINK)}>
      <Icon icon={ChevronLeft} size={15} className="shrink-0 text-muted" />
      <span className={cn(CRUMB_TEXT, 'max-w-[14rem]')}>{title}</span>
    </button>
  );
}
/** the crumb back to a side thread's chat: at the strip's left, its chevron 10px in and the title 13.5px clear of its end, like the bot's */
export const PARENT_LINK = 'max-w-full justify-self-start ps-2.5 pe-[13.5px]';
