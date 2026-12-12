// The bar over the board: back and forward through the workflows seen, the open workflows as tabs, and + for a new one.
// The tab on screen joins the board under it (rounded top corners and a curved foot each side, sliding to the tab picked).
// A tab closes with its ×, a middle click, Delete or its menu; a double click or F2 renames it in place; it's dragged
// along the row (or moved with ⌥⇧← →) to reorder. A workflow running shows a spinner where its icon goes. With one tab
// open the row is marked single and the tab has no ×.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowLeft, ArrowRight, ArrowRightToLine, Pencil, Plus, Workflow as WorkflowIcon, X, XCircle } from '../../components/ui/icons';
import { Icon, Spinner, Tooltip, claimContextMenu, cn, inFocusedField, openContextMenu, type MenuItems } from '../../components/ui';
import { useT } from '../../lib/i18n';

export interface TabInfo { id: string; name: string; running: boolean }

/** what the row asks of the page */
export interface TabActions {
  onOpen: (id: string) => void;
  onClose: (id: string) => void;
  onCloseOthers: (id: string) => void;
  onCloseRight: (id: string) => void;
  onMove: (id: string, index: number) => void;
  onRename: (id: string, name: string) => void;
  onNew: () => void;
}

/** a press moves this far before it drags the tab */
const DRAG_START = 4;
/** near the row's ends while dragging, it scrolls (at most this fast a frame) */
const DRAG_EDGE = 40;
const DRAG_SCROLL_MAX = 12;
/** a rename that loses focus this soon after it opened (the double click's own focus change) keeps it */
const RENAME_GUARD_MS = 400;
/** the picked tab is kept this far from the row's ends when scrolled to */
const FADE = 24;

export function TopBar({ tabs, current, canGo, onGo, readOnly = false, renaming, onRenaming, actions }: {
  tabs: TabInfo[]; current: string; canGo: { back: boolean; forward: boolean }; onGo: (step: -1 | 1) => void; readOnly?: boolean;
  /** the tab being renamed (the switcher's Rename asks for the one on screen) */
  renaming: string | null; onRenaming: (id: string | null) => void; actions: TabActions;
}) {
  const t = useT();
  return (
    <>
      <div className="no-drag flex items-center">
        <Tooltip label={t('common.back')} side="bottom"><button type="button" aria-label={t('common.back')} disabled={!canGo.back} onClick={() => onGo(-1)} className="wf-top-icon" data-rtl-mirror><Icon icon={ArrowLeft} size={17} /></button></Tooltip>
        <Tooltip label={t('workflows.forward')} side="bottom"><button type="button" aria-label={t('workflows.forward')} disabled={!canGo.forward} onClick={() => onGo(1)} className="wf-top-icon" data-rtl-mirror><Icon icon={ArrowRight} size={17} /></button></Tooltip>
      </div>
      <TabRow tabs={tabs} current={current} readOnly={readOnly} renaming={renaming} onRenaming={onRenaming} actions={actions} />
    </>
  );
}

interface Drag { id: string; pointer: number; x0: number; y0: number; scroll0: number; x: number; moving: boolean; target: number; frame: number }

function TabRow({ tabs, current, readOnly, renaming, onRenaming, actions }: {
  tabs: TabInfo[]; current: string; readOnly: boolean; renaming: string | null; onRenaming: (id: string | null) => void; actions: TabActions;
}) {
  const t = useT();
  const list = useRef<HTMLDivElement>(null);
  const shape = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const act = useRef(actions);
  act.current = actions;
  const single = tabs.length < 2;
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const tabEls = () => [...(list.current?.querySelectorAll<HTMLElement>('[data-tab-id]') ?? [])];
  const tabEl = (id: string) => tabEls().find((el) => el.dataset.tabId === id);

  // the shape under the picked tab: measured from it, sliding when another is picked (its trailing edge a beat behind)
  const last = useRef<{ id: string; left: number } | null>(null);
  const place = () => {
    const el = shape.current, row = el?.parentElement, box = list.current;
    const tab = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !row || !box || !tab) { if (el) el.dataset.hidden = ''; last.current = null; return; }
    const r = row.getBoundingClientRect(), b = tab.getBoundingClientRect(), v = box.getBoundingClientRect();
    const start = Math.max(b.left, v.left), end = Math.min(b.right, v.right);
    if (end - start < 1) { el.dataset.hidden = ''; last.current = null; return; }
    const left = start - r.left;
    const prev = last.current;
    const slide = !!prev && prev.id !== tab.dataset.tabId && el.dataset.hidden === undefined;
    el.style.setProperty('--wf-shape-start-delay', slide && left > prev.left ? '70ms' : '0ms');
    el.style.setProperty('--wf-shape-end-delay', slide && left < prev.left ? '70ms' : '0ms');
    if (!slide) el.dataset.instant = '';
    delete el.dataset.hidden;
    el.style.left = `${left}px`;
    el.style.right = `${r.width - left - (end - start)}px`;
    el.style.top = `${b.top - r.top}px`;
    el.style.height = `${r.bottom - b.top}px`;
    if (!slide) { void el.offsetWidth; delete el.dataset.instant; }
    last.current = { id: tab.dataset.tabId ?? '', left };
  };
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
  useLayoutEffect(() => { scrollToPicked(); place(); edges(); });
  useEffect(() => {
    const box = list.current;
    if (!box) return;
    // the row narrowing (a smaller window) keeps the picked tab in view, and its shape under it
    const ro = new ResizeObserver(() => { scrollToPicked(); place(); edges(); });
    ro.observe(box);
    const onScroll = () => { place(); edges(); };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || box.scrollWidth <= box.clientWidth || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      box.scrollLeft += e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 16 : e.deltaY;
    };
    box.addEventListener('scroll', onScroll, { passive: true });
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => { ro.disconnect(); box.removeEventListener('scroll', onScroll); box.removeEventListener('wheel', onWheel); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // dragging a tab along the row: it follows the pointer, the others make room, and it lands where it's let go
  const follow = (d: Drag) => {
    const box = list.current;
    if (!box) return;
    const items = tabEls().map((el) => ({ el, left: el.offsetLeft, width: el.offsetWidth }));
    const index = items.findIndex((it) => it.el.dataset.tabId === d.id);
    const self = items[index], first = items[0], lastItem = items.at(-1);
    if (!self || !first || !lastItem) return;
    const offset = Math.min(Math.max(d.x - d.x0 + box.scrollLeft - d.scroll0, first.left - self.left), lastItem.left + lastItem.width - self.left - self.width);
    const centre = self.left + self.width / 2 + offset;
    d.target = items.filter((it, i) => (i < index ? it.left + it.width / 2 < centre : i > index && it.left + it.width / 2 <= centre)).length;
    const room = self.width + (parseFloat(getComputedStyle(box).columnGap) || 0);
    items.forEach((it, i) => {
      const shift = i === index ? offset : i > index && i <= d.target ? -room : i < index && i >= d.target ? room : 0;
      it.el.style.transform = shift ? `translateX(${shift}px)` : '';
    });
    place();
  };
  const settle = (id: string, index: number) => {
    const before = new Map(tabEls().map((el) => [el, el.getBoundingClientRect().left]));
    for (const el of before.keys()) { el.style.transition = 'none'; el.style.transform = ''; }
    act.current.onMove(id, index);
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
  const onEndDrag = (e: PointerEvent) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    window.removeEventListener('pointermove', onMoveDrag);
    window.removeEventListener('pointerup', onEndDrag);
    window.removeEventListener('pointercancel', onEndDrag);
    if (!d.moving) return;
    cancelAnimationFrame(d.frame);
    list.current?.removeAttribute('data-dragging');
    tabEl(d.id)?.removeAttribute('data-dragged');
    swallowClick.current = true;
    setTimeout(() => { swallowClick.current = false; });
    settle(d.id, e.type === 'pointercancel' ? tabEls().findIndex((el) => el.dataset.tabId === d.id) : d.target);
  };
  const onDown = (e: ReactPointerEvent, id: string) => {
    if (e.button !== 0 || !e.isPrimary || drag.current || renaming === id || tabs.length < 2) return;
    if ((e.target as Element).closest('[data-tab-close]')) return;
    drag.current = { id, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, scroll0: list.current?.scrollLeft ?? 0, x: e.clientX, moving: false, target: 0, frame: 0 };
    window.addEventListener('pointermove', onMoveDrag);
    window.addEventListener('pointerup', onEndDrag);
    window.addEventListener('pointercancel', onEndDrag);
  };
  useEffect(() => () => {
    window.removeEventListener('pointermove', onMoveDrag);
    window.removeEventListener('pointerup', onEndDrag);
    window.removeEventListener('pointercancel', onEndDrag);
    if (drag.current) cancelAnimationFrame(drag.current.frame);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const moveBy = (id: string, by: -1 | 1) => {
    const at = tabs.findIndex((x) => x.id === id) + by;
    if (at >= 0 && at < tabs.length) settle(id, at);
  };
  const focusTab = (id: string) => requestAnimationFrame(() => tabEl(id)?.focus());
  const close = (id: string) => {
    const had = document.activeElement && list.current?.contains(document.activeElement);
    act.current.onClose(id);
    if (had) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus());
  };
  const rename = (id: string) => { if (!readOnly) { tabEl(id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); onRenaming(id); } };

  const menu = (e: ReactMouseEvent, id: string) => {
    if (inFocusedField(e.target)) return;
    claimContextMenu(e);
    const at = tabs.findIndex((x) => x.id === id);
    const items: MenuItems = [
      ...(!readOnly ? [{ label: t('workflows.rename'), icon: Pencil, onSelect: () => rename(id) }, 'separator' as const] : []),
      { label: t('workflows.tabs.close'), icon: X, onSelect: () => close(id) },
      { label: t('workflows.tabs.closeOthers'), icon: XCircle, disabled: tabs.length < 2, onSelect: () => act.current.onCloseOthers(id) },
      { label: t('workflows.tabs.closeRight'), icon: ArrowRightToLine, disabled: at >= tabs.length - 1, onSelect: () => act.current.onCloseRight(id) },
    ];
    setMenuFor(id);
    openContextMenu(items, { x: e.clientX, y: e.clientY });
  };
  useEffect(() => {
    if (!menuFor) return;
    const off = () => setMenuFor(null);
    window.addEventListener('pointerdown', off, true);
    window.addEventListener('keydown', off, true);
    return () => { window.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', off, true); };
  }, [menuFor]);

  const onKey = (e: KeyboardEvent, id: string) => {
    if (renaming === id) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); close(id); return; }
    if (e.key === 'F2') { e.preventDefault(); rename(id); return; }
    if (e.altKey && e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault(); e.stopPropagation();
      moveBy(id, (e.key === 'ArrowLeft') !== (document.dir === 'rtl') ? -1 : 1);
      focusTab(id);
      return;
    }
    if (!e.altKey && !e.shiftKey && !e.metaKey && !e.ctrlKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      const at = tabs.findIndex((x) => x.id === id);
      const back = (e.key === 'ArrowLeft') !== (document.dir === 'rtl');
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (at + (back ? -1 : 1) + tabs.length) % tabs.length;
      const to = tabs[next];
      if (to) { act.current.onOpen(to.id); focusTab(to.id); }
    }
  };

  return (
    <div className="wf-tab-row no-drag" data-single={single ? '' : undefined}>
      <span ref={shape} className="wf-tab-shape" aria-hidden data-hidden="" />
      <div ref={list} role="tablist" aria-label={t('workflows.tabs.list')} className="wf-tabs">
        {tabs.map((x) => (
          <div
            key={x.id}
            role="tab"
            tabIndex={x.id === current ? 0 : -1}
            aria-selected={x.id === current}
            data-tab-id={x.id}
            data-menu-open={menuFor === x.id ? '' : undefined}
            data-renaming={renaming === x.id ? '' : undefined}
            title={x.name}
            className="wf-tab"
            onPointerDown={(e) => onDown(e, x.id)}
            onClick={() => { if (!swallowClick.current && renaming !== x.id) act.current.onOpen(x.id); }}
            onDoubleClick={(e) => { if (!(e.target as Element).closest('[data-tab-close]')) rename(x.id); }}
            onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); close(x.id); } }}
            onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
            onContextMenu={(e) => menu(e, x.id)}
            onKeyDown={(e) => onKey(e, x.id)}
          >
            <span
              data-tab-close
              aria-hidden
              title={t('workflows.tabs.close')}
              className={cn('wf-tab-close', x.running && 'wf-tab-busy')}
              onPointerDown={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); if (renaming !== x.id) close(x.id); }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <span className="wf-tab-icon">{x.running ? <Spinner size={11} className="text-[var(--wf-fg-2)]" /> : <Icon icon={WorkflowIcon} size={14} />}</span>
              <Icon icon={X} size={14} className="wf-tab-x" />
            </span>
            {renaming === x.id ? (
              <RenameField name={x.name} onDone={(name, refocus) => {
                onRenaming(null);
                const v = name?.trim();
                if (v && v !== x.name) act.current.onRename(x.id, v);
                if (refocus) focusTab(x.id);
              }} />
            ) : <span className="wf-tab-title">{x.name}</span>}
            {x.running ? <span className="sr-only">{t('workflows.tabs.running')}</span> : null}
          </div>
        ))}
      </div>
      <Tooltip label={t('workflows.new')} side="bottom">
        <button type="button" aria-label={t('workflows.new')} disabled={readOnly} onClick={() => act.current.onNew()} className="wf-top-icon wf-tab-new"><Icon icon={Plus} size={18} /></button>
      </Tooltip>
    </div>
  );
}

/** the name typed in place over a tab's title: Enter keeps it, Esc puts it back, leaving the field keeps it */
function RenameField({ name, onDone }: { name: string; onDone: (name: string | null, refocus: boolean) => void }) {
  const t = useT();
  const opened = useRef(performance.now());
  const done = useRef(false);
  const finish = (v: string | null, refocus: boolean) => { if (done.current) return; done.current = true; onDone(v, refocus); };
  return (
    <input
      ref={(el) => { if (el && !done.current && document.activeElement !== el) requestAnimationFrame(() => { el.focus(); el.select(); }); }}
      defaultValue={name}
      dir="auto"
      maxLength={160}
      aria-label={t('workflows.name')}
      className="wf-tab-rename"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); finish(e.currentTarget.value, true); }
        if (e.key === 'Escape') { e.preventDefault(); finish(null, true); }
      }}
      onBlur={(e) => {
        const el = e.currentTarget;
        if (performance.now() - opened.current < RENAME_GUARD_MS) { requestAnimationFrame(() => el.focus()); return; }
        finish(el.value, false);
      }}
    />
  );
}
