// The Marketplace's shared pieces: the category chips (as many as fit, the rest under More), a section's title, an item's
// row (its picture, name and one line, then its button), a bot's and a skill's row, and the grey rows shown while a list
// is on its way.
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Bot, DirectoryBot, MarketSkill } from '@appubot/protocol';
import { ChevronDown } from '../../components/ui/icons';
import { FilterChip, Icon, Menu, Tooltip } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useChipFit } from '../apps/chips';
import { ROW_ADDED, ROW_BUTTON } from '../apps/AppRow';
import { BotTile, SkillTile } from './CardArt';
import { botsFromMarket, botsWithSkill, openMarketSheet, setMarketCategory } from './marketplaceStore';

const CHIP_GAP = 8;
/** the More chip and the gap before it */
const MORE_ROOM = 100;

interface Category { id: string; name: string }

/** A kind's categories, after the kinds' own chips: all of them on a phone, where the row scrolls sideways */
export function CategoryChips({ categories, value }: { categories: readonly Category[]; value: string }) {
  const t = useT();
  const narrow = useStore((s) => s.narrow);
  if (!categories.length) return null;
  if (!narrow) return <FittingChips categories={categories} value={value} />;
  return (
    <div role="group" aria-label={t('marketplace.categories')} className="mk-group">
      <i aria-hidden className="mk-rule" />
      {categories.map((c) => <FilterChip key={c.id} on={value === c.id} aria-pressed={value === c.id} label={c.name} onClick={() => setMarketCategory(value === c.id ? '' : c.id)} />)}
    </div>
  );
}

/** as many as fit on the line, the rest under More (a pick from it moves to the front); the chosen one pressed again goes back to every one */
function FittingChips({ categories, value }: { categories: readonly Category[]; value: string }) {
  const t = useT();
  const [front, setFront] = useState<string | null>(null);
  const ordered = useMemo(() => {
    const first = categories.find((c) => c.id === front);
    return first ? [first, ...categories.filter((c) => c !== first)] : categories;
  }, [categories, front]);
  const [ref, fit] = useChipFit(ordered, CHIP_GAP, MORE_ROOM);
  // the line before them is the row's first piece, which always has its place
  const shown = Math.max(0, fit.count - 1);
  const pick = (id: string) => {
    if (ordered.findIndex((c) => c.id === id) >= shown) setFront(id);
    setMarketCategory(value === id ? '' : id);
  };
  const more = ordered.slice(shown);
  return (
    <div ref={ref} role="group" aria-label={t('marketplace.categories')} className="mk-fit">
      <div style={{ maxWidth: fit.width }} className="mk-fit-line">
        <i aria-hidden className="mk-rule" />
        {ordered.map((c, i) => <FilterChip key={c.id} on={value === c.id} aria-pressed={value === c.id} label={c.name} onClick={() => pick(c.id)} {...(i >= shown ? { 'aria-hidden': true, tabIndex: -1 } : {})} />)}
      </div>
      {more.length ? (
        <Menu
          scrollAfter={9}
          items={more.map((c) => ({ label: c.name, current: c.id === value, onSelect: () => pick(c.id) }))}
          trigger={(p) => <FilterChip {...p} on={more.some((c) => c.id === value)} label={t('apps.view.moreChip')} end={<Icon icon={ChevronDown} size={13} />} />}
        />
      ) : null}
    </div>
  );
}

/** a section: its title, and View all at the end where there is more */
export function Section({ title, onAll, children }: { title: string; onAll?: () => void; children: ReactNode }) {
  const t = useT();
  const id = useId();
  return (
    <section aria-labelledby={id} className="mk-section">
      <div className="mk-head">
        <h2 id={id} className="mk-heading">{title}</h2>
        {onAll ? <button type="button" onClick={onAll} aria-label={`${t('marketplace.seeAll')}: ${title}`} className="mk-all ab-pill squircle">{t('marketplace.seeAll')}</button> : null}
      </div>
      {children}
    </section>
  );
}

/** The width of every row's button: the longest word one can hold in the app's language, from `ActionSizer` */
export function useActionWidth(): [RefObject<HTMLDivElement | null>, number | undefined] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => { if (el.offsetWidth) setWidth(el.offsetWidth); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}
export function ActionSizer({ of }: { of: RefObject<HTMLDivElement | null> }) {
  const t = useT();
  return (
    <div ref={of} aria-hidden className="mk-sizer">
      {(['apps.row.connect', 'apps.row.reconnect', 'prefs.common.add'] as const).map((k) => <span key={k} className={ROW_BUTTON}>{t(k)}</span>)}
      <span className={ROW_BUTTON}>{t('apps.row.added')}<Icon icon={ChevronDown} size={12} /></span>
    </div>
  );
}

/** an item: its picture, name and one line (`whole`: never cut short, it goes on below); the row opens its sheet. The button at its end is always there: Add by default. */
export function ItemRow({ name, line, whole, tile, onOpen, action }: { name: string; line: string; whole?: boolean; tile: ReactNode; onOpen: () => void; action?: ReactNode }) {
  const t = useT();
  return (
    <article className="mk-row squircle">
      <button type="button" className="mk-open" onClick={onOpen} aria-label={name}>
        <span className="mk-tile" aria-hidden>{tile}</span>
        <span className="mk-text">
          <span dir="auto" className="mk-name">{name}</span>
          <span dir="auto" className={whole ? 'mk-line mk-whole' : 'mk-line'}>{line}</span>
        </span>
      </button>
      <div className="mk-act">
        {action ?? <button type="button" className={ROW_BUTTON} onClick={onOpen} aria-label={`${t('prefs.common.add')} ${name}`}>{t('prefs.common.add')}</button>}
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
  return <ItemRow name={s.name} line={s.line} tile={<SkillTile slug={s.slug} color={s.color} />} onOpen={open} action={on.length ? <Added bots={on} onOpen={open} /> : undefined} />;
}

/** a bot added from here, or a skill some bots have (their names on hover); it opens the sheet */
function Added({ bots, onOpen }: { bots: Bot[]; onOpen: () => void }) {
  const t = useT();
  const label = t('marketplace.added', { name: bots.map((b) => b.name).join(', ') });
  return (
    <Tooltip label={label}>
      <button type="button" onClick={onOpen} aria-label={label} className={ROW_ADDED}>{t('apps.row.added')}</button>
    </Tooltip>
  );
}

/** grey rows while a list is on its way the first time */
export function Loading({ rows = 12 }: { rows?: number }) {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="mk-grid ab-skeleton">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="mk-ghost"><span className="mk-tile" /><span className="mk-text"><i /><i /></span><span className="mk-act"><b /></span></div>
      ))}
    </div>
  );
}
