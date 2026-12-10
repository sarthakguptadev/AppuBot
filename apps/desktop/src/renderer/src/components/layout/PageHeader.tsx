import { HEADER_STRIP } from '../../features/chat/ChatHeader';

/**
 * A page in the chat's place (the Dashboard, the Library, Planning, Search): the chat header's strip, empty, so the
 * page starts where a chat does and the window drags from it. The page's name is for screen readers only.
 */
export function PageStrip({ title }: { title: string }) {
  return (
    <header className={HEADER_STRIP}>
      <h1 className="sr-only">{title}</h1>
    </header>
  );
}

/** a page's column: the width of Settings' pages, centred */
export const PAGE_COLUMN = 'mx-auto w-full max-w-[720px] px-6';
/** a section's name over its rows: the palette's group label */
export const PAGE_LABEL = 'px-2.5 pt-5 pb-1 text-note font-medium text-muted/80 first:pt-1';
/** a row: the side panel's thread row (rounded rectangle, a light fill under the pointer, the darker one pressed) */
export const PAGE_ROW = 'squircle flex w-full min-w-0 items-center gap-3 rounded-row px-2.5 py-2 text-start outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)]';
