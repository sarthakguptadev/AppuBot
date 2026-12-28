import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, X } from './icons';
import { cn } from './cn';
import { Button } from './Button';
import { t } from '../../lib/i18n';
import { fadeStyle, useScrollEdges } from './scrollEdges';
import { leaveFrom } from './leave';
import { useSettingsSize } from './settingsSize';
import { SaidHere, useSpot } from './Said';

const stack: { id: string; close?: () => void }[] = [];
const drop = (id: string) => { const i = stack.findIndex((d) => d.id === id); if (i !== -1) stack.splice(i, 1); };
const isTop = (id: string) => stack[stack.length - 1]?.id === id;
/** True when any dialog is open (lets global shortcuts like Esc-to-reject stand down). */
export function isDialogOpen(): boolean {
  return stack.length > 0;
}

const watchers = new Set<() => void>();
const changed = () => { for (const w of [...watchers]) w(); };
/** Hears each dialog that opens or closes. */
export function watchDialogs(heard: () => void): () => void {
  watchers.add(heard);
  return () => { watchers.delete(heard); };
}
/** What closes each open dialog, the one in front last (the browser's Back on a phone: layout/backSwipe.ts). */
export function openDialogs(): (() => void)[] {
  return stack.flatMap((d) => (d.close ? [d.close] : []));
}
/** True while any dialog is open, as a hook (What's new waits for them to close before it opens by itself). */
export function useDialogOpen(): boolean {
  return useSyncExternalStore(watchDialogs, isDialogOpen);
}

/**
 * A full-window screen that isn't a `Dialog` counts as one while it is up (the launch gift): what opens by itself
 * (What's new) waits for it, and global shortcuts stand down. It answers whether the screen is the top one (a dialog
 * opened over it takes Esc). `onClose`: how it closes, where the browser's Back may close it.
 */
export function useModalPresence(open: boolean, onClose?: () => void): () => boolean {
  const id = useId();
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });
  const closes = !!onClose;
  useEffect(() => {
    if (!open) return;
    stack.push({ id, ...(closes ? { close: () => close.current?.() } : {}) });
    changed();
    return () => { drop(id); changed(); };
  }, [open, id, closes]);
  return () => isTop(id);
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * The Settings window's look, shared by every dialog: the page dimmed toward the content colour, with no blur, behind a
 * solid content surface with a hairline edge, 2xl corners and a deep shadow. A dialog rises in over the fading backdrop
 * and, closed, is gone at once while a still copy of it fades out (leave.ts).
 */
export const MODAL_BACKDROP = 'bg-[color-mix(in_srgb,var(--ab-content)_64%,transparent)]';
export const MODAL_SURFACE =
  'squircle rounded-sheet bg-[var(--ab-content)] text-fg shadow-[0_0_0_var(--ab-hair)_var(--ab-hairline),0_25px_50px_-12px_rgba(0,0,0,.4)]';

const sizes = { sm: 'w-[400px]', md: 'w-[520px]', lg: 'w-[720px]', xl: 'w-[min(1040px,calc(100vw-48px))] h-[min(720px,calc(100vh-48px))]' } as const;

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  /** a step reached from another: an arrow before the title, back to it */
  onBack?: () => void;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof sizes;
  className?: string;
  bodyClassName?: string;
  hideClose?: boolean;
  /** a control in the header, between the title and Close */
  headerAction?: ReactNode;
  /** the dialog's name for screen readers when it shows no title (the command palette) */
  label?: string;
  /** on screen in the frame it opens, with no entrance: what a shortcut opens many times a day (the command palette) */
  instant?: boolean;
}

function Panel({ onClose, onBack, title, description, children, footer, size = 'md', className, bodyClassName, hideClose, headerAction, label, instant }: Omit<DialogProps, 'open'>) {
  const id = useId();
  const said = useSpot('layer');
  const settingsSize = useSettingsSize();
  const ref = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [scroller, edges] = useScrollEdges();
  // most callers write `onClose` in place, a new one at each render: what opens the dialog and takes the focus runs once
  const close = useRef(onClose);
  useLayoutEffect(() => { close.current = onClose; });

  useLayoutEffect(() => {
    const el = root.current;
    return () => { if (!instant) leaveFrom(el); };
  }, [instant]);

  useEffect(() => {
    stack.push({ id, close: () => close.current() });
    changed();
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    const first = el?.querySelector<HTMLElement>('[autofocus], [data-autofocus]') ?? el?.querySelector<HTMLElement>(FOCUSABLE);
    // React's autoFocus focuses its field on mount without leaving an attribute: keep that focus if it's inside
    requestAnimationFrame(() => { if (!el?.contains(document.activeElement)) (first ?? el)?.focus(); });
    const onKey = (e: KeyboardEvent) => {
      if (!isTop(id)) return;
      if (e.key === 'Escape') { if (e.defaultPrevented) return; e.preventDefault(); close.current(); return; }
      // a menu inside the dialog handles its own Tab (it closes and gives focus back to its trigger)
      if (e.key === 'Tab' && el && !e.defaultPrevented) {
        const items = Array.from(el.querySelectorAll<HTMLElement>(FOCUSABLE))
          // only what Tab can reach: visible, and not taken out of the order (a listbox's options, tabIndex -1)
          .filter((x) => x.offsetParent !== null && x.tabIndex >= 0);
        if (!items.length) return;
        const firstEl = items[0]!;
        const lastEl = items[items.length - 1]!;
        // what had the focus is gone (the dialog's next step): back in, not on to the page behind
        if (document.activeElement === document.body) { e.preventDefault(); (e.shiftKey ? lastEl : firstEl).focus(); }
        else if (e.shiftKey && document.activeElement === firstEl) { e.preventDefault(); lastEl.focus(); }
        else if (!e.shiftKey && document.activeElement === lastEl) { e.preventDefault(); firstEl.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      drop(id);
      changed();
      prev?.focus?.();
    };
  }, [id]);

  return (
    <div ref={root} className={cn('fixed inset-0 z-50 flex items-center justify-center p-6', settingsSize)}>
      <div data-leave="scrim" className={cn(!instant && 'ab-scrim', 'absolute inset-0', MODAL_BACKDROP)} onMouseDown={onClose} />
      <div
        ref={ref}
        {...said.here}
        role="dialog"
        aria-modal="true"
        data-leave="sheet"
        // named and described by its own header, so a screen reader announces what opened
        aria-labelledby={title ? `${id}-title` : undefined}
        aria-label={title ? undefined : label}
        aria-describedby={description ? `${id}-description` : undefined}
        tabIndex={-1}
        className={cn(MODAL_SURFACE, !instant && 'ab-sheet', 'no-drag relative flex max-h-[calc(100vh-48px)] flex-col overflow-hidden outline-none', sizes[size], className)}
      >
        {title || !hideClose ? (
          // Settings' page header, a step down: Back, the title and Close on one line, the arrow and the cross drawn on the
          // content's own edges (their buttons reach past them), the description under it
          <div className="px-6 pt-5 pb-1">
            <div className="flex min-h-6 items-center gap-3">
              {onBack ? <Button variant="ghost" size="icon-sm" icon={ChevronLeft} aria-label={t('common.back')} data-rtl-mirror onClick={onBack} className="-my-1.5 -ms-3.5 -me-3" /> : null}
              <div className="min-w-0 flex-1">{title ? <h2 id={`${id}-title`} className="text-title font-semibold tracking-ui text-fg">{title}</h2> : null}</div>
              {headerAction ? <div className="-my-1.5 shrink-0">{headerAction}</div> : null}
              {!hideClose ? <Button variant="ghost" size="icon-sm" icon={X} aria-label={t('common.close')} onClick={onClose} className="-my-1.5 -me-3" /> : null}
            </div>
            {description ? <p id={`${id}-description`} className="mt-1 text-copy text-muted">{description}</p> : null}
          </div>
        ) : null}
        <div ref={scroller} style={fadeStyle(edges)} className={cn('ab-dialog-body min-h-0 flex-1 ps-6 pe-[calc(var(--spacing)*6-var(--ab-bar,0px))] py-4', bodyClassName)}>{children}</div>
        <SaidHere spot={said} className="shrink-0 px-6 pt-1 pb-4" />
        {footer ? <div className="flex items-center justify-end gap-2 px-6 pt-1 pb-5">{footer}</div> : null}
      </div>
    </div>
  );
}

export function Dialog(props: DialogProps) {
  const { open, ...rest } = props;
  // no DOM (a server render in tests): nothing to portal into
  if (typeof document === 'undefined') return null;
  return open ? createPortal(<Panel {...rest} />, document.body) : null;
}
