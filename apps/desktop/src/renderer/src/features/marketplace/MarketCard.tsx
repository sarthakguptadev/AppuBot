// The Marketplace's shared pieces: a category chip, a card (its picture, name and one line, then who made it and its
// action) and the grey cards shown while a list is on its way.
import type { CSSProperties, ReactNode } from 'react';
import { Plus } from '../../components/ui/icons';
import { Button, cn } from '../../components/ui';
import { SEGMENT, SegmentChip } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';

/** a category: the Library's type chip, filled while picked */
export function Chip({ on, label, count, onPick, hidden }: { on: boolean; label: string; count?: number; onPick: () => void; hidden?: boolean }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      onClick={onPick}
      className={cn(SEGMENT, 'h-6 shrink-0 px-2.5 text-copy', on ? 'font-medium text-fg' : 'font-normal text-muted hover:bg-[var(--page-hover)] hover:text-fg')}
    >
      {on ? <SegmentChip raised={false} /> : null}
      <span className="relative">{label}</span>
      {count === undefined ? null : <span className={cn('relative tabular-nums', on ? 'text-fg-2' : 'text-muted/80')}>{count}</span>}
    </button>
  );
}

/** a card: its picture, name and one line, then who made it and its action (Add by default); the card opens its sheet */
export function Card({ name, line, meta, thumb, style, onOpen, action }: { name: string; line: string; meta: string; thumb: ReactNode; style?: CSSProperties; onOpen: () => void; action?: ReactNode }) {
  const t = useT();
  return (
    <article className="mk-card" style={style}>
      <button type="button" className="mk-open" onClick={onOpen} aria-label={name}>
        <span className="mk-thumb" aria-hidden>{thumb}</span>
        <span className="mk-text">
          <span dir="auto" className="mk-name">{name}</span>
          <span dir="auto" className="mk-line">{line}</span>
        </span>
      </button>
      <div className="mk-foot">
        <span dir="auto" className="mk-meta">{meta}</span>
        {action ?? <Button size="xs" variant="secondary" icon={Plus} onClick={onOpen} aria-label={`${t('prefs.common.add')} ${name}`}>{t('prefs.common.add')}</Button>}
      </div>
    </article>
  );
}

/** grey cards while a list is on its way the first time */
export function Loading() {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="mk-grid ab-skeleton">
      {Array.from({ length: 6 }, (_, i) => <div key={i} className="mk-card mk-ghost" />)}
    </div>
  );
}
