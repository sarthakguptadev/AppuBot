/**
 * Escape on a rail page (Library, Marketplace, Planning, Usage, the Dashboard) closes it, back to the chat, unless the
 * key is for a field, a menu, a list or a dialog. At a narrow window (720 px and under) it doesn't: the header's back
 * button does it there.
 */
import { useEffect } from 'react';
import { isDialogOpen } from '../ui';
import { ui } from '../../lib/store';

const NARROW_PX = 720;

/** whether this Escape closes the page */
export function escapeClosesPage(e: Pick<KeyboardEvent, 'key' | 'defaultPrevented'>): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || isDialogOpen() || window.innerWidth <= NARROW_PX) return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return true;
  if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false;
  return !el.closest('[role="menu"],[role="listbox"],[role="dialog"],[role="combobox"]');
}

/** Escape closes the page while `on` (off while the page has something of its own to leave first). */
export function useEscapeClosesPage(on = true): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => { if (escapeClosesPage(e)) { e.preventDefault(); ui.closePage(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
}
