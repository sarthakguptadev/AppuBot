/**
 * A bot's title ("Staff", "Team lead") as one small grey tag, the same wherever it shows: beside its name in the
 * roster, under it on a pinned tile, in the folded rail's label, the chat header, the folder editor, the side panel.
 * `className` may make it bigger (the side panel's) but keeps its look.
 */
import { cn } from './cn';

export const TITLE_TAG = 'squircle inline-block min-w-0 max-w-[55%] shrink truncate rounded-[5px] bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] px-1.5 align-middle text-[11px] leading-[16px] font-medium text-muted';

export function TitleTag({ title, className }: { title: string; className?: string }) {
  return <span dir="auto" className={cn(TITLE_TAG, className)}>{title}</span>;
}
