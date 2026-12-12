// The chats open as tabs in the chat's top bar (chatTabState.ts keeps them): each bot's avatar and name, or a room's tile
// and name, the one on screen joined to the chat under it. A click shows a tab's chat; its ×, a middle click, Delete or
// its menu closes it; it's dragged along the row (or moved with ⌥⇧← →) to reorder. The tabs shrink to their narrowest,
// then the row scrolls sideways (the wheel scrolls it too), fading at an end with more past it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { Bot, Thread } from '@appubot/protocol';
import { BotAvatar, Icon, TitleTag, claimContextMenu, openContextMenu, type MenuItems } from '../ui';
import { ArrowRightToLine, Settings, X, XCircle } from '../ui/icons';
import { GroupTile } from './Sidebar';
import { closeChatTab, closeChatTabsRight, closeOtherChatTabs, moveChatTab, showTab, tabTarget, useChatTabsNow, type TabId } from './chatTabState';
import { headerMenuItems } from '../../features/chat/chatMenus';
import { openFind } from '../../features/chat/ThreadSearch';
import { openBotDetails, setPinned } from '../../lib/actions';
import { ui, useStore } from '../../lib/store';
import { useWorkKind, useWorkMood } from '../../lib/workMood';
import { chordLabel } from '../../lib/keys';
import { IS_MAC } from '../../lib/platform';
import { useT } from '../../lib/i18n';
import './chatTabStrip.css';

/** the keys that close the tab on screen (MainLayout): ⌘W on a Mac, where it closes nothing else; Ctrl+F4 elsewhere, where Ctrl+W hides the window */
export const CLOSE_TAB_KEYS = IS_MAC ? 'mod+w' : 'mod+f4';

/** a press moves this far before it drags the tab */
const DRAG_START = 4;
/** near the row's ends while dragging, it scrolls (at most this fast a frame) */
const DRAG_EDGE = 40;
const DRAG_SCROLL_MAX = 12;
/** the picked tab is kept this far from the row's ends when scrolled to */
const FADE = 24;

interface Drag { id: TabId; pointer: number; x0: number; y0: number; scroll0: number; x: number; moving: boolean; target: number; frame: number }

/**
 * `here`: the chat the header belongs to, always among the tabs and the one joined to the chat; a bot's chat passes
 * its bot and the thread on screen, which its tab shows
 */
export function ChatTabs({ here, bot, thread }: { here: TabId; bot?: Bot; thread?: Thread }) {
  const t = useT();
  const { ids, on } = useChatTabsNow(here);
  const list = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const [menuFor, setMenuFor] = useState<TabId | null>(null);

  const tabEls = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])];
  const tabEl = (id: TabId) => tabEls().find((el) => el.dataset.tabId === id);

  const scrollToPicked = () => {
    const box = list.current, tab = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !tab || drag.current?.moving) return;
    const start = tab.offsetLeft - FADE, end = tab.offsetLeft + tab.offsetWidth + FADE - box.clientWidth;
    if (start < box.scrollLeft) box.scrollLeft = start;
    else if (end > box.scrollLeft) box.scrollLeft = end;
  };
  /** the row fades at an end that has more tabs past it */
  const edges = () => {
    const box = list.current;
    if (!box) return;
    const max = box.scrollWidth - box.clientWidth;
    box.toggleAttribute('data-more-before', box.scrollLeft > 1);
    box.toggleAttribute('data-more-after', box.scrollLeft < max - 1);
  };
  useLayoutEffect(() => { scrollToPicked(); edges(); }, [on, ids.join('\n')]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    // the row narrowing (a smaller window, the side panel opening) keeps the picked tab in view
    const ro = new ResizeObserver(() => { scrollToPicked(); edges(); });
    ro.observe(box);
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || box.scrollWidth <= box.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      box.scrollLeft += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
    };
    box.addEventListener('scroll', edges, { passive: true });
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro.disconnect(); box.removeEventListener('scroll', edges); box.removeEventListener('wheel', onWheel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // dragging a tab along the row: it follows the pointer, the others make room, and it lands where it's let go
  const follow = (d: Drag) => {
    const box = list.current;
    if (!box) return;
    const items = tabEls().map((el) => ({ el, left: el.offsetLeft, width: el.offsetWidth }));
    const index = items.findIndex((it) => it.el.dataset.tabId === d.id);
    const self = items[index], first = items[0], last = items.at(-1);
    if (!self || !first || !last) return;
    const offset = Math.min(Math.max(d.x - d.x0 + box.scrollLeft - d.scroll0, first.left - self.left), last.left + last.width - self.left - self.width);
    const centre = self.left + self.width / 2 + offset;
    d.target = items.filter((it, i) => (i < index ? it.left + it.width / 2 < centre : i > index && it.left + it.width / 2 <= centre)).length;
    const room = self.width + (parseFloat(getComputedStyle(box).columnGap) || 0);
    items.forEach((it, i) => {
      const shift = i === index ? offset : i > index && i <= d.target ? -room : i < index && i >= d.target ? room : 0;
      it.el.style.transform = shift ? `translateX(${shift}px)` : '';
    });
  };
  const settle = (id: TabId, index: number) => {
    const before = new Map(tabEls().map((el) => [el, el.getBoundingClientRect().left]));
    for (const el of before.keys()) { el.style.transition = 'none'; el.style.transform = ''; }
    moveChatTab(id, index);
    // after React moves the tab: each slides from where it was to its new place
    requestAnimationFrame(() => {
      for (const [el, left] of before) {
        const dx = left - el.getBoundingClientRect().left;
        if (Math.abs(dx) > 0.5) el.style.transform = `translateX(${dx}px)`;
      }
      void list.current?.offsetWidth;
      for (const el of before.keys()) { el.style.transition = ''; el.style.transform = ''; }
    });
  };
  const autoScroll = () => {
    const d = drag.current, box = list.current;
    if (!d?.moving || !box) return;
    const r = box.getBoundingClientRect();
    const speed = d.x < r.left + DRAG_EDGE ? -(r.left + DRAG_EDGE - d.x) / 3 : d.x > r.right - DRAG_EDGE ? (d.x - r.right + DRAG_EDGE) / 3 : 0;
    if (speed) { box.scrollLeft += Math.max(-DRAG_SCROLL_MAX, Math.min(DRAG_SCROLL_MAX, speed)); follow(d); }
    d.frame = requestAnimationFrame(autoScroll);
  };
  const onMoveDrag = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    d.x = e.clientX;
    if (!d.moving) {
      if (Math.hypot(d.x - d.x0, e.clientY - d.y0) < DRAG_START) return;
      d.moving = true;
      list.current?.setAttribute('data-dragging', '');
      tabEl(d.id)?.setAttribute('data-dragged', '');
      d.frame = requestAnimationFrame(autoScroll);
    }
    follow(d);
  };
  const stopListening = () => {
    window.removeEventListener('pointermove', onMoveDrag);
    window.removeEventListener('pointerup', onEndDrag);
    window.removeEventListener('pointercancel', onEndDrag);
  };
  const onEndDrag = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    stopListening();
    if (!d.moving) return;
    cancelAnimationFrame(d.frame);
    list.current?.removeAttribute('data-dragging');
    tabEl(d.id)?.removeAttribute('data-dragged');
    swallowClick.current = true;
    setTimeout(() => { swallowClick.current = false; });
    settle(d.id, e.type === 'pointercancel' ? tabEls().findIndex((el) => el.dataset.tabId === d.id) : d.target);
  };
  const onDown = (e: ReactPointerEvent, id: TabId) => {
    if (e.button !== 0 || !e.isPrimary || drag.current || ids.length < 2) return;
    if ((e.target as Element).closest('[data-tab-close]')) return;
    drag.current = { id, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, scroll0: list.current?.scrollLeft ?? 0, x: e.clientX, moving: false, target: 0, frame: 0 };
    window.addEventListener('pointermove', onMoveDrag);
    window.addEventListener('pointerup', onEndDrag);
    window.addEventListener('pointercancel', onEndDrag);
  };
  useEffect(() => () => { stopListening(); if (drag.current) cancelAnimationFrame(drag.current.frame); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const focusPicked = () => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  const close = (id: TabId) => {
    const had = !!document.activeElement && !!list.current?.contains(document.activeElement);
    closeChatTab(id);
    if (had) focusPicked();
  };
  const closeItems = (id: TabId): MenuItems => {
    const at = ids.indexOf(id);
    return [
      { label: t('workflows.tabs.close'), icon: X, shortcut: id === on ? chordLabel(CLOSE_TAB_KEYS) : undefined, onSelect: () => close(id) },
      { label: t('workflows.tabs.closeOthers'), icon: XCircle, disabled: ids.length < 2, onSelect: () => closeOtherChatTabs(id) },
      { label: t('workflows.tabs.closeRight'), icon: ArrowRightToLine, disabled: at >= ids.length - 1, onSelect: () => closeChatTabsRight(id) },
    ];
  };
  const menu = (e: ReactMouseEvent, id: TabId, own: MenuItems) => {
    claimContextMenu(e);
    setMenuFor(id);
    openContextMenu([...own, ...(own.length ? ['separator' as const] : []), ...closeItems(id)], { x: e.clientX, y: e.clientY });
  };
  useEffect(() => {
    if (!menuFor) return;
    const off = () => setMenuFor(null);
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', off, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', off, true); };
  }, [menuFor]);

  const onKey = (e: KeyboardEvent, id: TabId) => {
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); close(id); return; }
    const back = (e.key === 'ArrowLeft') !== (document.dir === 'rtl');
    if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); e.stopPropagation();
      const at = ids.indexOf(id) + (back ? -1 : 1);
      if (at >= 0 && at < ids.length) settle(id, at);
      requestAnimationFrame(() => tabEl(id)?.focus());
      return;
    }
    if (!e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const at = ids.indexOf(id);
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (at + (back ? -1 : 1) + ids.length) % ids.length;
      const to = ids[next];
      if (to) { showTab(to); requestAnimationFrame(() => tabEl(to)?.focus()); }
    }
  };

  const shell = (id: TabId) => ({
    picked: id === on,
    menuOpen: menuFor === id,
    onDown: (e: ReactPointerEvent) => onDown(e, id),
    onOpen: () => { if (!swallowClick.current && id !== on) showTab(id); },
    onClose: () => close(id),
    onMenu: (e: ReactMouseEvent, own: MenuItems) => menu(e, id, own),
    onKey: (e: KeyboardEvent) => onKey(e, id),
  });

  return (
    <div className="chat-tabs">
      <div ref={list} role="tablist" aria-label={t('chat.tabs.list')} className="chat-tabs-list">
        {ids.map((id) => {
          const to = tabTarget(id);
          if (!to) return null;
          return 'botId' in to ? <BotTab key={id} id={id} botId={to.botId} {...(id === here ? { own: bot, thread } : {})} {...shell(id)} /> : <GroupTab key={id} id={id} groupId={to.groupId} {...shell(id)} />;
        })}
      </div>
    </div>
  );
}

interface ShellProps {
  id: TabId; picked: boolean; menuOpen: boolean;
  onDown: (e: ReactPointerEvent) => void; onOpen: () => void; onClose: () => void;
  onMenu: (e: ReactMouseEvent, own: MenuItems) => void; onKey: (e: KeyboardEvent) => void;
}

/** one tab: what it shows (`face`, `title`, `after` it), its × and `own` rows over its menu's Close ones */
function TabShell({ id, picked, menuOpen, onDown, onOpen, onClose, onMenu, onKey, label, face, title, after, own }: ShellProps & {
  label: string; face: ReactNode; title: string; after?: ReactNode; own: () => MenuItems;
}) {
  const t = useT();
  return (
    <div
      role="tab"
      tabIndex={picked ? 0 : -1}
      aria-selected={picked}
      aria-label={label}
      data-tab-id={id}
      data-menu-open={menuOpen ? '' : undefined}
      title={title}
      className="page-tab chat-tab"
      onPointerDown={onDown}
      onClick={onOpen}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(); } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onContextMenu={(e) => onMenu(e, own())}
      onKeyDown={onKey}
    >
      <span className="page-tab-shape" aria-hidden />
      {face}
      <span className="page-tab-title chat-tab-title">{title}</span>
      {after}
      <span
        data-tab-close
        aria-hidden
        title={t('workflows.tabs.close')}
        className="chat-tab-close"
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); onClose(); }}
      >
        <Icon icon={X} size={14} />
      </span>
    </div>
  );
}

/** an unread dot: a reply waits that hasn't been seen */
function UnreadDot({ label }: { label: string }) {
  return <span role="img" aria-label={label} className="ab-dot size-1.5 shrink-0 rounded-full bg-unread" />;
}

function BotTab({ botId, own, thread, ...shell }: ShellProps & { botId: string; own?: Bot; thread?: Thread }) {
  const listed = useStore((s) => s.bots.find((b) => b.id === botId));
  const bot = own ?? listed;
  if (!bot) return null;
  return shell.picked ? <PickedBotTab bot={bot} thread={thread} {...shell} /> : <OtherBotTab bot={bot} {...shell} />;
}

/** the bot on screen: its avatar as the chat's thread has it, its title, a dot for a reply waiting in another thread, and the chat header's menu */
function PickedBotTab({ bot, thread, ...shell }: ShellProps & { bot: Bot; thread: Thread | undefined }) {
  const t = useT();
  const needsYou = useStore((s) => !!thread && (thread.status === 'waiting' || s.pendingPermissions.some((p) => p.threadId === thread.id)));
  const work = useWorkMood(bot.id, thread?.id);
  const kind = useWorkKind(bot.id, thread?.id);
  // a bot with a main thread: its threads carry their own marks in the lists, so none dots its tab
  const othersUnread = useStore((s) => !bot.mainThreadId && s.threads.some((x) => x.botId === bot.id && x.id !== thread?.id && !!s.unread[x.id]));
  const own = () => headerMenuItems({
    pinned: !!bot.pinned,
    on: {
      threads: () => ui.openRight('threads'),
      settings: () => openBotDetails(bot.id),
      rename: () => ui.openModal({ kind: 'rename-bot', botId: bot.id }),
      pin: () => void setPinned(bot, !bot.pinned),
      find: openFind,
      copyId: () => void navigator.clipboard.writeText(bot.id),
    },
  });
  return (
    <TabShell
      {...shell}
      label={bot.name}
      title={bot.name}
      face={<BotAvatar bot={bot} size={20} compact mood={needsYou ? 'needs-you' : work ?? 'rest'} work={kind} className="ab-bot-calm" />}
      after={<><TitleTag title={bot.title} />{othersUnread ? <UnreadDot label={t('chat.header.unreadElsewhere')} /> : null}</>}
      own={own}
    />
  );
}

/** a bot open behind: its avatar (working while a chat of its runs), and a dot while a reply in any of its threads is unread */
function OtherBotTab({ bot, ...shell }: ShellProps & { bot: Bot }) {
  const t = useT();
  const work = useWorkMood(bot.id);
  const kind = useWorkKind(bot.id);
  const needsYou = useStore((s) => s.pendingPermissions.some((p) => !p.resolvedAt && s.threads.some((x) => x.id === p.threadId && x.botId === bot.id)));
  const unread = useStore((s) => s.threads.some((x) => x.botId === bot.id && !!s.unread[x.id]));
  return (
    <TabShell
      {...shell}
      label={bot.name}
      title={bot.name}
      face={<BotAvatar bot={bot} size={20} compact mood={needsYou ? 'needs-you' : work ?? 'rest'} work={kind} className="ab-bot-calm" />}
      after={unread ? <UnreadDot label={t('sidebar.unread')} /> : null}
      own={() => []}
    />
  );
}

/** a group's room: its members' tile and its name; its menu opens its settings */
function GroupTab({ groupId, ...shell }: ShellProps & { groupId: string }) {
  const t = useT();
  const group = useStore((s) => s.groups.find((g) => g.id === groupId));
  const bots = useStore((s) => s.bots);
  if (!group) return null;
  const members = group.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  return (
    <TabShell
      {...shell}
      label={group.name}
      title={group.name}
      face={<GroupTile members={members} size={20} bare />}
      own={() => [{ label: t('groups.view.settings'), icon: Settings, onSelect: () => ui.openModal({ kind: 'group', groupId: group.id }) }]}
    />
  );
}
