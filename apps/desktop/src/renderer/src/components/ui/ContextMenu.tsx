/**
 * The right-click menu: one host in the window opens what the surfaces under the pointer gathered
 * (contextMenuEvents.ts) as the app's own menu (Menu.tsx's panel, rows and keys) at the pointer. A selection
 * under the pointer puts Copy first. Fields you type in keep the platform's menu (Cut, Copy, Paste, spelling:
 * main/electron/editMenu.ts), as does a right-click no surface claimed.
 */
import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import { Copy } from './icons';
import { MenuPanel, type MenuItems } from './Menu';
import { isEditable, menuPoint, mergeSections, placeAt, takeContextMenu } from './contextMenuEvents';
import { watchLongPress } from './longPress';
import { shortcut } from '../../lib/platform';
import { t } from '../../lib/i18n';

const useContextMenu = create<{ at: { x: number; y: number } | null; items: MenuItems; n: number; label?: string }>()(() => ({ at: null, items: [], n: 0 }));

/** Opens a menu at a point (a surface that builds its menu itself, outside a right-click); `label` names what it's for. */
export function openContextMenu(items: MenuItems, at: { x: number; y: number }, label?: string): void {
  if (!items.length) return;
  useContextMenu.setState((s) => ({ at, items, n: s.n + 1, label }));
}

export function closeContextMenu(): void {
  useContextMenu.setState({ at: null });
}

/** The selection's text when the right-click landed inside it ('' elsewhere). */
function selectionAt(target: EventTarget | null): string {
  const sel = window.getSelection();
  const text = sel && !sel.isCollapsed ? sel.toString() : '';
  if (!text.trim() || !(target instanceof Node)) return '';
  for (let i = 0; i < sel!.rangeCount; i++) if (sel!.getRangeAt(i).intersectsNode(target)) return text;
  return '';
}

export function ContextMenuHost() {
  const { at, items, n, label } = useContextMenu();

  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const { claimed, sections } = takeContextMenu(e);
      if (claimed || e.defaultPrevented || isEditable(e.target)) return;
      const merged = mergeSections(sections);
      if (!merged.length) return;
      const selected = selectionAt(e.target);
      const copy: MenuItems = selected ? [{ label: t('ctx.copy'), icon: Copy, shortcut: shortcut('C'), onSelect: () => void navigator.clipboard.writeText(selected) }] : [];
      e.preventDefault();
      const el = e.target instanceof Element ? e.target : null;
      openContextMenu(mergeSections([copy, merged]), menuPoint(e, el?.getBoundingClientRect() ?? null));
    };
    const close = () => closeContextMenu();
    window.addEventListener('contextmenu', onContext);
    const noPress = watchLongPress();
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      noPress();
      window.removeEventListener('contextmenu', onContext);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, []);

  const place = useCallback((w: number, h: number) => placeAt(at?.x ?? 0, at?.y ?? 0, w, h, window.innerWidth, window.innerHeight), [at]);
  if (!at) return null;
  // a right-click menu shows whole (a long one only scrolls in a short window)
  return <MenuPanel key={n} items={items} place={place} onClose={closeContextMenu} scrollAfter={30} label={label} />;
}
