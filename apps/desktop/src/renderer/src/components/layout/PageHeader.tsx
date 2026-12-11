import { useId, type ReactNode, type Ref } from 'react';
import { HEADER_STRIP } from '../../features/chat/ChatHeader';
import { cn } from '../ui';

/**
 * A page in the chat's place that the rail doesn't open (Search): the chat header's strip, empty, so the
 * page starts where a chat does and the window drags from it. The page's name is for screen readers only.
 */
export function PageStrip({ title }: { title: string }) {
  return (
    <header className={HEADER_STRIP}>
      <h1 className="sr-only">{title}</h1>
    </header>
  );
}

/**
 * A page the rail opens (Dashboard, Workflows, Usage, Planning, Library): a 38px header on the window's colour (the
 * page's name, then its controls at the end, the room between dragging the window), and the page itself on a rounded
 * panel under it. `lead` goes before the name (a back button in a narrow window); `titleHidden` leaves the name to
 * screen readers when the lead already shows what the page is.
 */
export function PageFrame({ title, titleRef, titleHidden, lead, actions, className, panelClassName, children }: {
  title: ReactNode; titleRef?: Ref<HTMLHeadingElement>; titleHidden?: boolean; lead?: ReactNode; actions?: ReactNode;
  className?: string; panelClassName?: string; children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn('page-frame flex min-w-0 flex-1 flex-col text-fg', className)}>
      <header className="app-header drag flex min-h-[38px] shrink-0 flex-wrap items-center gap-x-2 pt-[2px] ps-[26px] pe-3">
        {lead}
        <h1 id={id} ref={titleRef} tabIndex={-1} className={titleHidden ? 'sr-only' : 'min-w-0 flex-1 truncate text-[14px] leading-5 font-medium text-fg outline-none'}>{title}</h1>
        {titleHidden ? <span className="flex-1" /> : null}
        {actions ? <div className="no-drag flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      <div className={cn('page-panel flex min-h-0 flex-1 flex-col overflow-hidden', panelClassName)}>{children}</div>
    </section>
  );
}

/** a page's column: the width of Settings' pages, centred */
export const PAGE_COLUMN = 'mx-auto w-full max-w-[720px] px-6';
/** a section's name over its rows: the palette's group label */
export const PAGE_LABEL = 'px-2.5 pt-5 pb-1 text-note font-medium text-muted/80 first:pt-1';
/** a row: the side panel's thread row (rounded rectangle, a light fill under the pointer, the darker one pressed) */
export const PAGE_ROW = 'squircle flex w-full min-w-0 items-center gap-3 rounded-row px-2.5 py-2 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)]';
