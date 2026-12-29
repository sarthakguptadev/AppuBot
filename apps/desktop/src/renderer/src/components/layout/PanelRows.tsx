/**
 * The side panel's parts (panelBoxes.css): its list (one card, each row a tile in its own colour, its name and where it
 * leads), and what its pages are made of: their scroller and a quiet card.
 */
import type { CSSProperties, MouseEvent, ReactNode } from 'react';
import { Icon, cn } from '../ui';
import { ChevronRight, type IconComponent } from '../ui/icons';

export function PanelRows({ children }: { children: ReactNode }) {
  return <div className="panel-list squircle">{children}</div>;
}

/** `value`: a word at the end; `mark`: what a click does there, for a row that opens no page; `id`: its page's. */
export function PanelRow({ id, icon, tone, label, value, failed, mark = ChevronRight, onClick }: {
  id?: string; icon: IconComponent; tone: string; label: string; value?: string; failed?: boolean; mark?: IconComponent; onClick: (e: MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button" className="panel-row" data-panel-row={id} style={{ '--row-tone': tone } as CSSProperties}
      // Safari gives a clicked button no focus, and a page goes back to the row it came from
      onClick={(e) => { e.currentTarget.focus({ preventScroll: true }); onClick(e); }}
    >
      <span className="panel-tile squircle"><Icon icon={icon} size={17} /></span>
      <span className="panel-row-line">
        <span className="panel-row-name">{label}</span>
        {value ? <span className="panel-row-value" data-failed={failed || undefined}>{value}</span> : null}
        <span className="panel-row-mark" data-rtl-mirror={mark === ChevronRight ? '' : undefined}><Icon icon={mark} size={16} /></span>
      </span>
    </button>
  );
}

/** What a page holds, scrolling under its top. */
export function PanelScroll({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('panel-boxes panel-scroll', className)}>{children}</div>;
}

/** A page's card: a faint fill and a hairline edge. `list`: rows sit a little in, their highlight following its corners. */
export function PanelCard({ children, list, className }: { children: ReactNode; list?: boolean; className?: string }) {
  return <div className={cn('panel-card squircle', list && 'panel-card-list', className)}>{children}</div>;
}

/** The quiet line under a page's text: where it is kept, or that it is saving. */
export function PageFoot({ children }: { children?: ReactNode }) {
  return <div className="flex h-10 shrink-0 items-center gap-2 px-1 text-note text-muted">{children}</div>;
}
