import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronRight, MoreHorizontal, Pin, type LucideIcon } from './icons';
import { cn } from './cn';
import { Icon } from './Icon';
import { TYPE_AHEAD_MS, menuTarget, typeAheadTarget } from './menuKeys';
import { claimContextMenu, tidy } from './contextMenuEvents';
import { leaveFrom } from './leave';
import { growsFrom } from './Popover';
import { useSettingsSize } from './settingsSize';

export interface MenuItem {
  label: string;
  icon?: LucideIcon;
  /** drawn where the icon goes, for things that aren't icons (a provider's logo) */
  leading?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  /** its keyboard shortcut, drawn muted at the row's end ("⌘K", "⌥↑") */
  shortcut?: string;
  /** the picker's current choice: a long list opens scrolled to it */
  current?: boolean;
  /** a check at the row's end (a select's chosen option) */
  checked?: boolean;
  /** one of a single-choice group: told to screen readers as a radio, its `checked` with no check drawn */
  radio?: boolean;
  /** a separator line above it (in a submenu, or a menu given as a plain list) */
  separatorBefore?: boolean;
  /** a submenu: shown beside the item while the pointer is on it, or by click, Enter or →; ← and Esc go back */
  items?: Omit<MenuItem, 'items' | 'more'>[];
  /**
   * The item's own actions behind a ⋯ at its end (shown under the pointer, with keyboard focus and while open), opened
   * beside it like a submenu by a click on the ⋯ or →; a click anywhere else on the row picks the item.
   */
  more?: Omit<MenuItem, 'items' | 'more'>[];
  /** the ⋯'s name for screen readers */
  moreLabel?: string;
  /**
   * A pushpin at the row's end, a check of its own: shown under the pointer and with keyboard focus, always while on.
   * Toggling it leaves the menu open; a click anywhere else on the row picks the item.
   */
  pin?: { on: boolean; label: string; onToggle: () => void };
  /** picking it leaves the menu open (a row that loads more rows) */
  stay?: boolean;
}

/**
 * A row's fill, everywhere a list sits in a box: a light ink wash under the pointer, a darker one while it's pressed,
 * picked (the keyboard's row, the current choice) or holding its menu open. Instant, like every surface.
 */
export const ROW_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]';
export const ROW_PRESS = 'active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]';
export const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]';

/**
 * Every floating list's panel (menus, submenus, pickers, the composer's / and @ lists): the raised surface with its
 * hairline edge, 18px continuous corners and 5px around the rows. Popovers take the same surface and corners.
 */
export const MENU_PANEL = 'glass-popover ab-pop squircle rounded-menu p-[5px]';
/**
 * A menu row: 34px, 14px text, a 16px muted icon 6px before it. A rounded rectangle in both looks, its corners the
 * panel's own less the 5px between them (18 − 5 = 13), never a pill. Shared by the app's other lists that read as menus.
 */
export const MENU_ITEM =
  'menu-row squircle flex h-control w-full items-center gap-beside rounded-menu-row px-pad-sm text-start text-copy outline-none disabled:opacity-40';
/** A row with a second line under its name (a picker's option and what it does): the menu row's shape, as tall as it needs. */
export const MENU_ITEM_TALL = 'squircle flex w-full items-start gap-1.5 rounded-menu-row px-2.5 py-2 text-start outline-none disabled:opacity-40';
export const MENU_ITEM_IDLE = cn('text-fg focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]', ROW_HOVER, ROW_PRESS);
export const MENU_ITEM_DANGER = 'text-danger hover:bg-danger-soft focus-visible:bg-danger-soft';
/** A separator between groups of a menu: a half-pixel hairline 9px in from the rows' edges, with 5px above and below. */
export const MENU_SEPARATOR = 'mx-[9px] my-[5px] h-[.5px] bg-[var(--ab-hairline)]';
/** A menu row's icon: 16px with a 1.25px line (24-unit stroke), a touch lighter than elsewhere at that size. */
export const MENU_ICON_SIZE = 16;
export const MENU_ICON_STROKE = 1.875;

/** A row's insides: its icon (or what stands in for one), label, hint, then a submenu's chevron or a check. */
function itemBody(it: MenuItem) {
  return (
    <>
      {it.leading ?? (it.icon ? <Icon icon={it.icon} size={MENU_ICON_SIZE} strokeWidth={MENU_ICON_STROKE} className={it.danger ? '' : 'text-muted'} /> : null)}
      <span className="min-w-0 flex-1 truncate">{it.label}</span>
      {it.hint}
      {it.shortcut ? <span className="ms-4 shrink-0 text-note text-muted pointer-coarse:hidden">{it.shortcut}</span> : null}
      {it.items ? <Icon icon={ChevronRight} size={18} strokeWidth={1.667} className="-me-1 text-muted" /> : null}
      {it.checked && !it.radio ? <Icon icon={Check} size={14} className="-me-0.5 text-fg" /> : null}
    </>
  );
}

/** A menu's items that can take focus, in order. */
function menuItems(root: HTMLElement | null): HTMLElement[] {
  return root ? Array.from(root.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)')) : [];
}

/** Item height and the menu's padding (both sides), in px. */
const ITEM_H = 34;
/** the same in a window as narrow as a phone's (narrow.css) */
const ITEM_H_NARROW = 44;
/** and in a menu Settings opens (settingsSize.css) */
const ITEM_H_SETTINGS = 36;
const MENU_PAD = 10;

/** A menu's rows: its items, with separators between groups. */
export type MenuItems = (MenuItem | 'separator')[];

/** Where an open panel goes, given its size: its top-left corner (and a least width). */
export type MenuPlace = (width: number, height: number) => { top: number; left: number; minWidth?: number };

/**
 * An open menu's panel and its submenu (both in portals): the rows, their keys and the outside click that closes it.
 * `place` puts it (under a trigger, at the pointer); `onClose(refocus)` ends it, `refocus` when a key or a pick closed
 * it, so the focus goes back to where it was when it opened. A mousedown in `keep` (its trigger) leaves it to the trigger.
 */
export function MenuPanel({ items: rows, place, onClose, keep, className, scrollAfter = 8, label }: {
  items: MenuItems;
  place: MenuPlace;
  onClose: (refocus: boolean) => void;
  keep?: RefObject<HTMLElement | null>;
  className?: string;
  scrollAfter?: number;
  label?: string;
}) {
  const items = tidy(rows);
  const settingsSize = useSettingsSize();
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; minWidth?: number; up?: boolean; origin?: string } | null>(null);
  /** what had focus when the menu opened (its trigger, usually), given it back when the menu closes from the keyboard */
  const returnTo = useRef<HTMLElement | null>(null);
  /** the item whose submenu is open, where it is, and whether its first item takes the focus (a key opened it) */
  const [sub, setSub] = useState<{ index: number; rect: DOMRect; focus: boolean } | null>(null);
  const subMenu = useRef<HTMLDivElement>(null);
  const [subPos, setSubPos] = useState<{ top: number; left: number } | null>(null);
  const subAt = useRef<number | null>(null);
  subAt.current = sub?.index ?? null;
  const count = items.filter((it) => it !== 'separator').length;
  /** a row with a ⋯: every row keeps room for it, so their checks and hints line up */
  const withMore = items.some((it) => it !== 'separator' && !!it.more);
  const maxHeight = count > scrollAfter ? `min(${(scrollAfter + 0.5) * (document.documentElement.hasAttribute('data-narrow') ? ITEM_H_NARROW : settingsSize ? ITEM_H_SETTINGS : ITEM_H) + MENU_PAD}px, calc(100vh - 16px))` : undefined;

  useLayoutEffect(() => {
    const h = menu.current?.offsetHeight ?? 0;
    const w = menu.current?.offsetWidth ?? 220;
    const p = place(w, h);
    // over its trigger, it eases in from below (index.css .ab-pop), growing from the trigger; at the pointer, from its corner
    const t = keep?.current?.getBoundingClientRect();
    const up = !!t && p.top + h <= t.top + 1;
    setPos({ ...p, up, origin: t ? growsFrom(t, p.left, w, up) : '0 0' });
  }, [place]);

  // closed, it is gone at once and a still copy of it (and its open submenu) fades out (leave.ts)
  useLayoutEffect(() => {
    const el = menu.current;
    return () => { leaveFrom(el); leaveFrom(subMenu.current); };
  }, []);

  // a page that scrolls under an open menu takes the menu along with its trigger
  useEffect(() => {
    const follow = (e: Event) => {
      if (e.type === 'scroll' && e.target instanceof Node && menu.current?.contains(e.target)) return;
      const p = place(menu.current?.offsetWidth ?? 220, menu.current?.offsetHeight ?? 0);
      setPos((was) => (was && (was.top !== p.top || was.left !== p.left) ? { ...was, ...p } : was));
    };
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => { window.removeEventListener('scroll', follow, true); window.removeEventListener('resize', follow); };
  }, [place]);

  // a long list opens on the item that is checked (a picker's current choice), if there is one
  useLayoutEffect(() => {
    if (!maxHeight) return;
    menu.current?.querySelector<HTMLElement>('[data-current]')?.scrollIntoView({ block: 'nearest' });
  }, [maxHeight]);

  // focus goes into the menu as it opens (a mouse open draws no ring: focus-visible follows the last input)
  useLayoutEffect(() => {
    returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = menu.current?.querySelector<HTMLElement>('[data-current]:not(:disabled)') ?? menuItems(menu.current)[0];
    el?.focus({ preventScroll: true });
  }, []);

  // a submenu sits beside its item (to the right, else the left), its first row level with the item
  useLayoutEffect(() => {
    if (!sub) { setSubPos(null); return; }
    const w = subMenu.current?.offsetWidth ?? 200;
    const h = subMenu.current?.offsetHeight ?? 0;
    const left = sub.rect.right + 4 + w > window.innerWidth - 8 ? Math.max(8, sub.rect.left - 4 - w) : sub.rect.right + 4;
    setSubPos({ top: Math.max(8, Math.min(sub.rect.top - MENU_PAD / 2, window.innerHeight - h - 8)), left });
    if (sub.focus) menuItems(subMenu.current)[0]?.focus({ preventScroll: true });
  }, [sub]);

  const openSub = (index: number, el: HTMLElement, focus: boolean) => setSub({ index, rect: el.getBoundingClientRect(), focus });
  /** closes the submenu; `back`: the focus goes back to its item */
  const closeSub = (back: boolean) => {
    const at = subAt.current;
    setSub(null);
    if (back && at !== null) menu.current?.querySelector<HTMLElement>(`[data-index="${at}"]`)?.focus({ preventScroll: true });
  };

  const close = (refocus: boolean) => {
    setSub(null);
    const to = returnTo.current;
    onClose(refocus);
    if (refocus && to?.isConnected) to.focus({ preventScroll: true });
  };
  const pick = (it: Omit<MenuItem, 'items' | 'more'>) => { if (!it.stay) close(true); it.onSelect(); };

  // type-ahead: letters typed jump to the item that starts with them; a space mid-word is part of the word, not a pick
  const typed = useRef({ text: '', at: 0 });
  const typeAhead = (e: ReactKeyboardEvent, list: HTMLElement[]): boolean => {
    if (e.key.length !== 1 || e.metaKey || e.ctrlKey || e.altKey) return false;
    const now = Date.now();
    if (now - typed.current.at > TYPE_AHEAD_MS) typed.current.text = '';
    if (e.key === ' ' && !typed.current.text) return false;
    typed.current = { text: typed.current.text + e.key, at: now };
    e.preventDefault();
    const to = typeAheadTarget(list.map((el) => el.dataset.label ?? ''), list.indexOf(document.activeElement as HTMLElement), typed.current.text);
    if (to !== null) list[to]?.focus();
    return true;
  };

  const onMenuKey = (e: ReactKeyboardEvent) => {
    const list = menuItems(menu.current);
    if (!list.length) return;
    if (e.key === 'Tab') { e.preventDefault(); close(true); return; }
    const focused = document.activeElement as HTMLElement;
    const index = Number(focused?.dataset.index);
    const it = items[index];
    if (e.key === 'ArrowRight' && it && it !== 'separator' && (it.items || it.more)) { e.preventDefault(); openSub(index, it.more ? (focused.parentElement ?? focused) : focused, true); return; }
    if (typeAhead(e, list)) { setSub(null); return; }
    const to = menuTarget(e.key, list.indexOf(focused), list.length);
    if (to === null) return;
    e.preventDefault();
    setSub(null);
    list[to]?.focus();
  };

  const onSubKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Tab') { e.preventDefault(); close(true); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); closeSub(true); return; }
    const list = menuItems(subMenu.current);
    if (typeAhead(e, list)) return;
    const to = menuTarget(e.key, list.indexOf(document.activeElement as HTMLElement), list.length);
    if (to === null) return;
    e.preventDefault();
    list[to]?.focus();
  };

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !subMenu.current?.contains(t) && !keep?.current?.contains(t)) close(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (subAt.current !== null) closeSub(true);
      else close(true);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('mousedown', onDown); window.removeEventListener('keydown', onKey, true); };
  }, []);

  return (
    <>
      {createPortal(
        <div
          ref={menu}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          // a right-click on the menu itself is the menu's: no other menu opens over it
          onContextMenu={(e) => e.preventDefault()}
          style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, minWidth: pos?.minWidth, maxHeight, transformOrigin: pos?.origin }}
          data-side={pos?.up ? 'top' : undefined}
          data-leave="pop"
          className={cn(MENU_PANEL, 'no-drag fixed z-[60] max-h-[min(420px,calc(100vh-16px))] max-w-[calc(100vw-16px)] min-w-[220px] overflow-y-auto overscroll-contain', settingsSize, className)}
        >
          {items.map((it, i) =>
            it === 'separator' ? (
              <div key={`s${i}`} role="separator" className={MENU_SEPARATOR} />
            ) : it.pin ? (
              <div key={it.label} role="none" className="group/pin relative">
                <button
                  type="button"
                  role="menuitem"
                  disabled={it.disabled}
                  data-current={it.current || undefined}
                  data-index={i}
                  data-label={it.label}
                  onMouseEnter={() => { if (sub) setSub(null); }}
                  onClick={() => pick(it)}
                  className={cn(MENU_ITEM, MENU_ITEM_IDLE, 'pe-9')}
                >
                  {itemBody(it)}
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={it.pin.on}
                  aria-label={it.pin.label}
                  onClick={it.pin.onToggle}
                  className={cn('menu-end squircle absolute end-1.5 top-1/2 grid size-control-xs -translate-y-1/2 place-items-center rounded-full outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] hover:text-fg focus-visible:opacity-100 focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] group-hover/pin:opacity-100 group-focus-within/pin:opacity-100', it.pin.on ? 'text-fg' : 'text-muted opacity-0')}
                >
                  <Icon icon={Pin} size={16} />
                </button>
              </div>
            ) : it.more ? (
              <div
                key={it.label}
                role="none"
                className="group/more relative"
                // a right-click on the row opens its own actions, as the ⋯ does
                onContextMenu={(e) => { e.preventDefault(); openSub(i, e.currentTarget, false); }}
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={it.disabled}
                  data-current={it.current || undefined}
                  data-index={i}
                  data-label={it.label}
                  onMouseEnter={() => { if (sub && sub.index !== i) setSub(null); }}
                  onClick={() => pick(it)}
                  className={cn(MENU_ITEM, MENU_ITEM_IDLE, 'pe-9', sub?.index === i && ROW_ON)}
                >
                  {itemBody(it)}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  aria-label={it.moreLabel}
                  aria-haspopup="menu"
                  aria-expanded={sub?.index === i}
                  onClick={(e) => openSub(i, e.currentTarget.parentElement ?? e.currentTarget, e.detail === 0)}
                  className="menu-end squircle absolute end-1.5 top-1/2 grid size-control-xs -translate-y-1/2 place-items-center rounded-full text-muted opacity-0 outline-none group-hover/more:opacity-100 hover:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] hover:text-fg focus-visible:opacity-100 focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] aria-expanded:opacity-100 aria-expanded:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)] aria-expanded:text-fg"
                >
                  <Icon icon={MoreHorizontal} size={16} />
                </button>
              </div>
            ) : (
              <button
                key={it.label}
                type="button"
                role={it.radio ? 'menuitemradio' : 'menuitem'}
                aria-checked={it.radio ? !!it.checked : undefined}
                disabled={it.disabled}
                data-current={it.current || undefined}
                data-index={i}
                data-label={it.label}
                aria-haspopup={it.items ? 'menu' : undefined}
                aria-expanded={it.items ? sub?.index === i : undefined}
                aria-keyshortcuts={it.shortcut}
                onMouseEnter={(e) => { if (it.items) openSub(i, e.currentTarget, false); else if (sub) setSub(null); }}
                onClick={(e) => {
                  if (it.items) { openSub(i, e.currentTarget, e.detail === 0); return; }
                  pick(it);
                }}
                className={cn(MENU_ITEM, it.danger ? MENU_ITEM_DANGER : MENU_ITEM_IDLE, withMore && 'pe-9', sub?.index === i && ROW_ON)}
              >
                {itemBody(it)}
              </button>
            ),
          )}
        </div>,
        document.body,
      )}
      {sub
        ? createPortal(
            <div
              ref={subMenu}
              role="menu"
              aria-label={(items[sub.index] as MenuItem).moreLabel ?? (items[sub.index] as MenuItem).label}
              onKeyDown={onSubKey}
              onContextMenu={(e) => e.preventDefault()}
              style={{ top: subPos?.top ?? -9999, left: subPos?.left ?? -9999, transformOrigin: subPos && subPos.left < sub.rect.left ? 'right top' : 'left top' }}
              data-leave="pop"
              className={cn(MENU_PANEL, 'no-drag fixed z-[61] min-w-[180px]', settingsSize)}
            >
              {((items[sub.index] as MenuItem).items ?? (items[sub.index] as MenuItem).more ?? []).map((s, n) => (
                <Fragment key={`${n}:${s.label}`}>
                  {s.separatorBefore ? <div role="separator" className={MENU_SEPARATOR} /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    disabled={s.disabled}
                    data-label={s.label}
                    aria-keyshortcuts={s.shortcut}
                    onClick={() => pick(s)}
                    className={cn(MENU_ITEM, s.danger ? MENU_ITEM_DANGER : MENU_ITEM_IDLE)}
                  >
                    {itemBody(s)}
                  </button>
                </Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/**
 * Dropdown menu anchored to its trigger (rendered in a portal, closes on outside click / Esc). Past `scrollAfter`
 * items it stops growing and scrolls, showing half of the next item so the list reads as longer. Opening it moves
 * focus to its current (else first) item; ↑↓, Home and End move between items, typed letters jump to the item they
 * start, Tab closes it, and closing it with Esc or a pick hands focus back to where it was. A right-click on its
 * trigger opens it too, under the trigger.
 */
export function Menu({ trigger, items, align = 'end', side = 'bottom', className, anchorClassName, scrollAfter = 8, matchWidth = false, label }: {
  trigger: (props: { onClick: () => void; 'aria-expanded': boolean; 'aria-haspopup': 'menu' }) => ReactNode;
  items: MenuItems;
  align?: 'start' | 'center' | 'end';
  /** under its trigger, over it (12px away), or beside it at its end (its top edge level with the trigger's), 10px away */
  side?: 'bottom' | 'top' | 'right';
  className?: string;
  /** classes for the trigger's wrapper (e.g. flex-1 so a trigger can fill a row) */
  anchorClassName?: string;
  /** how many items show before the list scrolls */
  scrollAfter?: number;
  /** at least as wide as its trigger (a select's list under its field) */
  matchWidth?: boolean;
  /** the menu's name for screen readers */
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const place = useCallback<MenuPlace>((width, h) => {
    const r = anchor.current!.getBoundingClientRect();
    const w = Math.max(width, matchWidth ? r.width : 0);
    if (side === 'right') {
      const rtl = document.dir === 'rtl';
      const left = rtl ? Math.max(8, r.left - 10 - w) : Math.min(r.right + 10, window.innerWidth - w - 8);
      return { top: Math.max(8, Math.min(r.top, window.innerHeight - h - 8)), left };
    }
    let top = side === 'top' ? r.top - h - 12 : r.bottom + 6;
    if (side === 'top' ? top < 8 : top + h > window.innerHeight - 8) top = side === 'top' ? Math.min(r.bottom + 6, window.innerHeight - h - 8) : Math.max(8, r.top - h - 6);
    const left = align === 'end' ? Math.max(8, r.right - w)
      : align === 'center' ? Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8))
      : Math.min(r.left, window.innerWidth - w - 8);
    return { top, left, minWidth: matchWidth ? Math.max(r.width, 220) : undefined };
  }, [align, side, matchWidth]);

  return (
    <>
      <span
        ref={anchor}
        className={cn('inline-flex', anchorClassName)}
        onContextMenu={(e) => { claimContextMenu(e); setOpen(true); }}
      >
        {trigger({ onClick: () => setOpen((o) => !o), 'aria-expanded': open, 'aria-haspopup': 'menu' })}
      </span>
      {open ? <MenuPanel items={items} place={place} onClose={() => setOpen(false)} keep={anchor} className={className} scrollAfter={scrollAfter} label={label} /> : null}
    </>
  );
}
