// The Marketplace's shared pieces: the category chips (as many as fit, the rest under More), an item's row (its picture,
// name and one line, then its action), a bot's and a skill's row, and the grey rows shown while a list is on its way.
import { useMemo, useState, type ReactNode } from 'react';
import type { Bot, DirectoryBot, MarketSkill } from '@appubot/protocol';
import { Check, ChevronDown, Plus } from '../../components/ui/icons';
import { Button, Icon, Menu, Tooltip, cn } from '../../components/ui';
import { SEGMENT, SegmentChip } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useChipFit } from '../apps/chips';
import { ADDED_PILL } from '../apps/AppRow';
import { BotTile, SkillTile } from './CardArt';
import { botsFromMarket, botsWithSkill, openMarketSheet, setMarketCategory } from './marketplaceStore';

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

/**
 * an item: its picture, name and one line, cut with a fade; the row opens its sheet. Its action at the end is Add by
 * default, which shows under the pointer, on keyboard focus and always on touch (`.mk-add`).
 */
export function ItemRow({ name, line, tile, onOpen, action }: { name: string; line: string; tile: ReactNode; onOpen: () => void; action?: ReactNode }) {
  const t = useT();
  return (
    <article className="mk-row squircle">
      <button type="button" className="mk-open" onClick={onOpen} aria-label={name}>
        <span className="mk-tile" aria-hidden>{tile}</span>
        <span className="mk-text">
          <span dir="auto" className="mk-name">{name}</span>
          <span dir="auto" className="mk-line">{line}</span>
        </span>
      </button>
      <div className="mk-act">
        {action ?? <Button size="xs" variant="secondary" icon={Plus} className="mk-add" onClick={onOpen} aria-label={`${t('prefs.common.add')} ${name}`}>{t('prefs.common.add')}</Button>}
      </div>
    </article>
  );
}

export function BotRow({ bot: b }: { bot: DirectoryBot }) {
  const bots = useStore((st) => st.bots);
  const on = useMemo(() => botsFromMarket(bots, b.slug), [bots, b.slug]);
  const open = () => openMarketSheet({ kind: 'bot', slug: b.slug });
  return <ItemRow name={b.name} line={b.description} tile={<BotTile look={b.look} />} onOpen={open} action={on.length ? <Added bots={on} onOpen={open} /> : undefined} />;
}

export function SkillRow({ skill: s }: { skill: MarketSkill }) {
  const bots = useStore((st) => st.bots);
  const skills = useStore((st) => st.skills);
  const on = useMemo(() => {
    const ids = botsWithSkill(skills, s.slug);
    return bots.filter((b) => ids.includes(b.id));
  }, [bots, skills, s.slug]);
  const open = () => openMarketSheet({ kind: 'skill', slug: s.slug });
  return <ItemRow name={s.name} line={s.line} tile={<SkillTile slug={s.slug} color={s.color} size={20} />} onOpen={open} action={on.length ? <Added bots={on} onOpen={open} /> : undefined} />;
}

/** a bot added from here, or a skill some bots have (their names on hover); it opens the sheet */
function Added({ bots, onOpen }: { bots: Bot[]; onOpen: () => void }) {
  const t = useT();
  const label = t('marketplace.added', { name: bots.map((b) => b.name).join(', ') });
  return (
    <Tooltip label={label}>
      <button type="button" onClick={onOpen} aria-label={label} className={ADDED_PILL}><Icon icon={Check} size={13} />{t('apps.row.added')}</button>
    </Tooltip>
  );
}

/** grey rows while a list is on its way the first time */
export function Loading({ rows = 12 }: { rows?: number }) {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="mk-grid ab-skeleton">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="mk-ghost"><span className="mk-tile" /><span className="mk-text"><i /><i /></span></div>
      ))}
    </div>
  );
}
