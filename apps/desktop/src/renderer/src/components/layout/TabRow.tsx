// The window's top row, over every page: AppuBot's mark over the rail, in the box and corners of the rail's own buttons; fold the list, back and forward beside the first tab; then what is open as
// tabs (chatTabState.ts keeps them) and + for a new one. The tabs start where the page does beside the list, so they
// stand in one place whatever page shows and move only with the list's fold. A click shows a tab; its ×, a middle click,
// Delete or its menu closes it, except the last one, which stays; it's dragged along the row (or moved with ⌥⇧← →). The
// tabs shrink to their narrowest, then the row scrolls sideways (the wheel too), fading at an end with more past it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { fileTitle } from '@appubot/chat-core';
import type { Bot, FileAttachment } from '@appubot/protocol';
import { BotAvatar, FlatLogo, Icon, Tooltip, claimContextMenu, openContextMenu, type MenuItems } from '../ui';
import { AppWindow, ArrowLeft, ArrowRight, ArrowRightToLine, Plus, Search, Settings, SidebarLeft, Waypoints, X, XCircle, type IconComponent } from '../ui/icons';
import { GroupTile } from './Sidebar';
import { closeChatTab, closeChatTabsRight, closeOtherChatTabs, moveChatTab, openNewTab, showTab, useTabRow, type TabId } from './chatTabState';
import { goHistory, useHistoryCan } from './chatNav';
import { RAIL_PAGES } from './railPages';
import { FOLDED_WIDTH, toggleSidebar, useSidebarFold } from './sidebarFold';
import type { Place } from './chatHistory';
import { useWindowEntry } from '../../features/dashboard/windowEntry';
import { typeGlyph } from '../../features/library/glyph';
import { workflowNamed, workflowRunStatus, workflowWaits } from '../../features/workflows/openWorkflows';
import { useWorkKind, useWorkMood } from '../../lib/workMood';
import { chordLabel, commandLabel } from '../../lib/keys';
import { IS_MAC } from '../../lib/platform';
import { RAIL_WIDTH, groupWaits, ui, useStore, type MainPage } from '../../lib/store';
import { useT } from '../../lib/i18n';
import './tabRow.css';

/** the keys that close the tab on screen (MainLayout) */
const CLOSE_TAB_KEYS = IS_MAC ? 'mod+w' : 'mod+f4';
/** a press moves this far before it drags the tab */
const DRAG_START = 4;
/** near the row's ends while dragging, it scrolls (at most this fast a frame) */
const DRAG_EDGE = 40;
const DRAG_SCROLL_MAX = 12;
/** the picked tab is kept this far from the row's ends when scrolled to */
const FADE = 24;

interface Drag { id: TabId; pointer: number; x0: number; y0: number; scroll0: number; x: number; moving: boolean; target: number; frame: number }

/** Fold the list, back, forward: the list's room wide, so the tabs start where the page beside it does. */
function RowStart() {
  const t = useT();
  const folded = useSidebarFold((s) => s.folded);
  const list = useStore((s) => s.sidebarWidth);
  const can = useHistoryCan();
  const fold = t(folded ? 'sidebar.unfold' : 'prefs.keys.sidebar');
  return (
    <div className="tab-row-start" data-folded={folded ? '' : undefined} style={{ width: RAIL_WIDTH + (folded ? FOLDED_WIDTH : list) }}>
      <Tooltip label={fold} keys={commandLabel('sidebar')} side="bottom"><button type="button" aria-label={fold} aria-expanded={!folded} aria-keyshortcuts="Meta+B Control+B" onClick={toggleSidebar} className="tab-row-btn"><Icon icon={SidebarLeft} size={17} /></button></Tooltip>
      <Tooltip label={t('common.back')} side="bottom"><button type="button" aria-label={t('common.back')} disabled={!can.back} onClick={() => goHistory('back')} className="tab-row-btn"><Icon icon={ArrowLeft} size={17} /></button></Tooltip>
      <Tooltip label={t('workflows.forward')} side="bottom"><button type="button" aria-label={t('workflows.forward')} disabled={!can.forward} onClick={() => goHistory('forward')} className="tab-row-btn"><Icon icon={ArrowRight} size={17} /></button></Tooltip>
    </div>
  );
}

export function TabRow() {
  const t = useT();
  const { tabs, on } = useTabRow();
  const ids = tabs.map((x) => x.id);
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
    // the row narrowing (a smaller window, the list opening) keeps the picked tab in view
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
  /** the drag's own listeners, off again when it ends or the row goes */
  const stop = useRef<(() => void) | null>(null);
  const onDown = (e: ReactPointerEvent, id: TabId) => {
    if (e.button !== 0 || !e.isPrimary || drag.current || ids.length < 2) return;
    if ((e.target as Element).closest('[data-tab-close]')) return;
    drag.current = { id, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, scroll0: list.current?.scrollLeft ?? 0, x: e.clientX, moving: false, target: 0, frame: 0 };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || ev.pointerId !== d.pointer) return;
      d.x = ev.clientX;
      if (!d.moving) {
        if (Math.hypot(d.x - d.x0, ev.clientY - d.y0) < DRAG_START) return;
        d.moving = true;
        list.current?.setAttribute('data-dragging', '');
        tabEl(d.id)?.setAttribute('data-dragged', '');
        d.frame = requestAnimationFrame(autoScroll);
      }
      follow(d);
    };
    const end = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d || ev.pointerId !== d.pointer) return;
      stop.current?.();
      if (!d.moving) return;
      list.current?.removeAttribute('data-dragging');
      tabEl(d.id)?.removeAttribute('data-dragged');
      swallowClick.current = true;
      setTimeout(() => { swallowClick.current = false; });
      settle(d.id, ev.type === 'pointercancel' ? tabEls().findIndex((el) => el.dataset.tabId === d.id) : d.target);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    stop.current = () => {
      if (drag.current) cancelAnimationFrame(drag.current.frame);
      drag.current = null;
      stop.current = null;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  };
  useEffect(() => () => stop.current?.(), []);

  const focusPicked = () => requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  const close = (id: TabId) => {
    const had = !!document.activeElement && !!list.current?.contains(document.activeElement);
    closeChatTab(id);
    if (had) focusPicked();
  };
  const menu = (e: ReactMouseEvent, id: TabId, own: MenuItems) => {
    claimContextMenu(e);
    setMenuFor(id);
    openContextMenu([
      ...own, ...(own.length ? ['separator' as const] : []),
      { label: t('workflows.tabs.close'), icon: X, shortcut: id === on ? chordLabel(CLOSE_TAB_KEYS) : undefined, disabled: ids.length < 2, onSelect: () => close(id) },
      { label: t('workflows.tabs.closeOthers'), icon: XCircle, disabled: ids.length < 2, onSelect: () => closeOtherChatTabs(id) },
      { label: t('workflows.tabs.closeRight'), icon: ArrowRightToLine, disabled: ids.indexOf(id) >= ids.length - 1, onSelect: () => closeChatTabsRight(id) },
    ], { x: e.clientX, y: e.clientY });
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
    const at = ids.indexOf(id);
    if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); e.stopPropagation();
      const to = at + (e.key === 'ArrowLeft' ? -1 : 1);
      if (to >= 0 && to < ids.length) settle(id, to);
      requestAnimationFrame(() => tabEl(id)?.focus());
      return;
    }
    if (e.altKey || e.shiftKey || e.metaKey || e.ctrlKey || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const to = ids[e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (at + (e.key === 'ArrowLeft' ? -1 : 1) + ids.length) % ids.length];
    if (to) { showTab(to); requestAnimationFrame(() => tabEl(to)?.focus()); }
  };

  const shell = (id: TabId): ShellProps => ({
    id,
    picked: id === on,
    lone: ids.length < 2,
    menuOpen: menuFor === id,
    onDown: (e) => onDown(e, id),
    onOpen: () => { if (!swallowClick.current && id !== on) showTab(id); },
    onClose: () => close(id),
    onMenu: (e, own) => menu(e, id, own),
    onKey: (e) => onKey(e, id),
  });

  return (
    <header className="tab-row drag">
      <span className="tab-row-logo" style={{ width: RAIL_WIDTH }}><FlatLogo size={28} className="rounded-control-sm" /></span>
      <RowStart />
      <div ref={list} role="tablist" aria-label={t('tabs.open')} className="tab-row-list">
        {tabs.map(({ id, at }) => <PlaceTab key={id} at={at} {...shell(id)} />)}
      </div>
      <Tooltip label={t('tabs.new')} side="bottom"><button type="button" aria-label={t('tabs.new')} onClick={openNewTab} className="tab-row-btn"><Icon icon={Plus} size={17} /></button></Tooltip>
    </header>
  );
}

interface ShellProps {
  id: TabId; picked: boolean; lone: boolean; menuOpen: boolean;
  onDown: (e: ReactPointerEvent) => void; onOpen: () => void; onClose: () => void;
  onMenu: (e: ReactMouseEvent, own: MenuItems) => void; onKey: (e: KeyboardEvent) => void;
}

/** one tab: what it shows (`face`, `title`, `after` it), its × and `own` rows over its menu's Close ones */
function TabShell({ state, id, picked, lone, menuOpen, onDown, onOpen, onClose, onMenu, onKey, face, title, after, own }: ShellProps & {
  face: ReactNode; title: string; after?: ReactNode; own?: () => MenuItems;
  /** what it is doing, for a screen reader */
  state?: string | false;
}) {
  const t = useT();
  return (
    <div
      role="tab"
      tabIndex={picked ? 0 : -1}
      aria-selected={picked}
      aria-label={state ? `${title}, ${state}` : title}
      data-tab-id={id}
      data-menu-open={menuOpen ? '' : undefined}
      title={title}
      className="open-tab"
      onPointerDown={onDown}
      onClick={onOpen}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onClose(); } }}
      onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
      onContextMenu={(e) => onMenu(e, own?.() ?? [])}
      onKeyDown={onKey}
    >
      <span className="open-tab-face">{face}</span>
      <span dir="auto" className="open-tab-title">{title}</span>
      {after}
      {lone ? null : (
        <span
          data-tab-close
          aria-hidden
          title={t('workflows.tabs.close')}
          className="open-tab-close"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onClose(); }}
        >
          <Icon icon={X} size={14} />
        </span>
      )}
    </div>
  );
}

const dot = (label: string, tone: string) => <span role="img" aria-label={label} className={`ab-dot size-2 shrink-0 rounded-full ${tone}`} />;

/** a tab by what it is open on: a room, a bot's chat, a workflow, the Library's open file, or a page */
function PlaceTab({ at, ...shell }: ShellProps & { at: Place }) {
  if (!at.page) return at.groupId ? <GroupTab groupId={at.groupId} {...shell} /> : <BotTab botId={at.botId ?? ''} {...shell} />;
  if (at.page === 'workflows' && at.workflowId) return <WorkflowTab workflowId={at.workflowId} {...shell} />;
  if (at.file) return <TabShell {...shell} face={<Icon icon={fileIcon(at.file.file)} size={16} />} title={fileTitle(at.file.file)} />;
  return <PageTab page={at.page as MainPage} {...shell} />;
}

const fileIcon = (f: FileAttachment): IconComponent => {
  const kind = /^(image|video|audio)\//.exec(f.mimeType)?.[1] as 'image' | 'video' | 'audio' | undefined;
  return typeGlyph({ kind: kind ?? 'file', name: f.name, mimeType: f.mimeType });
};

/** a page; the Dashboard's menu opens it in a window of its own too */
function PageTab({ page, ...shell }: ShellProps & { page: MainPage }) {
  const t = useT();
  const item = RAIL_PAGES.find((x) => x.page === page);
  const [icon, name] = item ? [item.icon, t(item.label)] : page === 'search' ? [Search, t('common.search')] : [AppWindow, t('tabs.new')];
  const openWindow = useWindowEntry();
  const own = page === 'dashboard' && openWindow ? () => [{ label: t('dashboard.openWindow'), icon: AppWindow, onSelect: openWindow }] : undefined;
  return <TabShell {...shell} face={<Icon icon={icon} size={16} />} title={name} own={own} />;
}

/** a workflow: its name (a blank one's until it is saved), and a dot while it runs, or waits on you */
function WorkflowTab({ workflowId, ...shell }: ShellProps & { workflowId: string }) {
  const t = useT();
  const name = useStore((s) => workflowNamed(s, workflowId)) ?? t('workflows.new');
  const running = useStore((s) => workflowRunStatus(s, workflowId) === 'running');
  const waits = useStore((s) => workflowWaits(s, workflowId));
  return <TabShell {...shell} face={<Icon icon={Waypoints} size={16} />} title={name} state={waits && t('shared.roster.needsYou')} after={waits ? dot(t('sidebar.needsYou'), 'bg-attention') : running ? dot(t('workflows.tabs.running'), 'bg-[var(--page-success)]') : null} />;
}

/** a bot's chat: its face (working while a chat of its runs), and a dot while it waits on you, or while a reply in any of its threads is unread */
function BotTab({ botId, ...shell }: ShellProps & { botId: string }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === botId));
  return bot ? <KnownBotTab bot={bot} {...shell} /> : null;
}
function KnownBotTab({ bot, ...shell }: ShellProps & { bot: Bot }) {
  const t = useT();
  const work = useWorkMood(bot.id);
  const kind = useWorkKind(bot.id);
  const needsYou = useStore((s) => s.threads.some((x) => x.botId === bot.id && (x.status === 'waiting' || s.pendingPermissions.some((p) => !p.resolvedAt && p.threadId === x.id))));
  const unread = useStore((s) => s.threads.some((x) => x.botId === bot.id && !!s.unread[x.id]));
  return (
    <TabShell
      {...shell}
      title={bot.name}
      state={needsYou ? t('shared.roster.needsYou') : !!work && t('shared.roster.working')}
      face={<BotAvatar bot={bot} size={20} compact mood={needsYou ? 'needs-you' : work ?? 'rest'} work={kind} className="ab-bot-calm" />}
      after={needsYou ? dot(t('sidebar.needsYou'), 'bg-attention') : unread ? dot(t('sidebar.unread'), 'bg-unread') : null}
    />
  );
}

/** a group's room: its members' faces and its name; its menu opens its settings */
function GroupTab({ groupId, ...shell }: ShellProps & { groupId: string }) {
  const t = useT();
  const group = useStore((s) => s.groups.find((g) => g.id === groupId));
  const bots = useStore((s) => s.bots);
  const needsYou = useStore((s) => groupWaits(s, groupId));
  if (!group) return null;
  const members = group.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  return (
    <TabShell
      {...shell}
      title={group.name}
      state={needsYou ? t('shared.roster.needsYou') : !!group.working.length && t('shared.roster.working')}
      after={needsYou ? dot(t('sidebar.needsYou'), 'bg-attention') : null}
      face={<GroupTile members={members} working={group.working} size={20} bare />}
      own={() => [{ label: t('groups.view.settings'), icon: Settings, onSelect: () => ui.openModal({ kind: 'group', groupId: group.id }) }]}
    />
  );
}
