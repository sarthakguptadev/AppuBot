// The Marketplace's shared pieces: the category chips (as many as fit, the rest under More), a card (its picture, name
// and one line, then who made it and its action) and the grey cards shown while a list is on its way.
import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown, Plus } from '../../components/ui/icons';
import { Button, Icon, Menu, cn } from '../../components/ui';
import { SEGMENT, SegmentChip } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { useChipFit } from '../apps/chips';
import { setMarketCategory } from './marketplaceStore';

const CHIP_GAP = 4;
/** the More chip and the gap before it */
const MORE_ROOM = 84;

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

/** "All" and a tab's categories, as many as fit on the line, the rest under More (a pick from it moves to the front) */
export function CategoryChips({ categories, total, value }: { categories: readonly { id: string; name: string; count?: number }[]; total?: number; value: string }) {
  const t = useT();
  const [front, setFront] = useState<string | null>(null);
  const ordered = useMemo(() => {
    const first = categories.find((c) => c.id === front);
    return first ? [first, ...categories.filter((c) => c !== first)] : categories;
  }, [categories, front]);
  const [ref, fit] = useChipFit(ordered, CHIP_GAP, MORE_ROOM);
  const shown = Math.max(0, fit.count - 1);
  const pick = (id: string) => {
    if (id && ordered.findIndex((c) => c.id === id) >= shown) setFront(id);
    setMarketCategory(id);
  };
  const more = ordered.slice(shown);
  return (
    <div ref={ref} className="flex min-h-6 items-start gap-1">
      <div role="tablist" aria-label={t('marketplace.categories')} style={{ maxWidth: fit.width }} className="flex h-6 min-w-0 flex-wrap gap-1 overflow-hidden">
        <Chip on={!value} label={t('marketplace.all')} count={total} onPick={() => pick('')} />
        {ordered.map((c, i) => <Chip key={c.id} on={value === c.id} label={c.name} count={c.count} onPick={() => pick(c.id)} hidden={i >= shown} />)}
      </div>
      {more.length ? (
        <Menu
          scrollAfter={9}
          items={more.map((c) => ({ label: c.name, current: c.id === value, onSelect: () => pick(c.id) }))}
          trigger={(p) => (
            <button {...p} type="button" className={cn(SEGMENT, 'h-6 shrink-0 gap-1 px-2.5 text-copy text-muted hover:bg-[var(--page-hover)] hover:text-fg aria-expanded:bg-[var(--page-pressed)]')}>
              {t('apps.view.moreChip')}<Icon icon={ChevronDown} size={13} />
            </button>
          )}
        />
      ) : null}
    </div>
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
