// The Marketplace: every bot and skill on appu.bot, in the rail beside Workflows. The header picks Bots or Skills and
// searches; under it, the categories as chips on a frosted bar, then the cards. A card opens its sheet (BotSheet,
// SkillSheet), where Add brings it in; a card's own Add opens the same sheet. A site Add opens a sheet here too
// (marketplaceStore.ts), so nothing is added before Add.
import { useEffect, useMemo, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import type { DirectoryBot, MarketSkill } from '@appubot/protocol';
import { AlertCircle, Plus, Search } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, cn } from '../../components/ui';
import { SEGMENT, SEGMENT_TRACK, SegmentChip } from '../../components/ui/Tabs';
import { PageFrame } from '../../components/layout/PageHeader';
import { refreshDirectory, refreshSkills, useDirectory, useSkillsIndex } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { categoryChips, filterBots, filterSkills, openMarketSheet, setMarketCategory, setMarketQuery, setMarketTab, useMarketplace, type MarketTab } from './marketplaceStore';
import { BotSheet } from './BotSheet';
import { SkillSheet } from './SkillSheet';
import '../workflows/workflows.css';
import './marketplace.css';

export function MarketplaceView() {
  const t = useT();
  const { tab, query, category, open } = useMarketplace();
  const bots = useDirectory();
  const skills = useSkillsIndex();
  // each list is read again whenever the page opens (the last one shows meanwhile)
  useEffect(() => { void refreshDirectory(); void refreshSkills(); }, []);
  const list = tab === 'bots' ? bots : skills;
  const chips = useMemo(() => categoryChips(tab, bots.index, skills.index), [tab, bots.index, skills.index]);
  const total = tab === 'bots' ? bots.index?.bots.length ?? 0 : skills.index?.skills.length ?? 0;
  const shownBots = useMemo(() => (bots.index ? filterBots(bots.index, query, category) : []), [bots.index, query, category]);
  const shownSkills = useMemo(() => (skills.index ? filterSkills(skills.index, query, category) : []), [skills.index, query, category]);
  const count = tab === 'bots' ? shownBots.length : shownSkills.length;

  let body;
  if (!list.index && list.failed) {
    body = <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={() => void (tab === 'bots' ? refreshDirectory() : refreshSkills())}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  } else if (!list.index) {
    body = <Loading />;
  } else if (!count) {
    body = <EmptyState icon={Search} title={t('marketplace.empty')} className="py-16" />;
  } else {
    body = (
      <div className="mk-grid">
        {tab === 'bots'
          ? shownBots.map((b) => <BotCard key={b.slug} bot={b} />)
          : shownSkills.map((s) => <SkillCard key={s.slug} skill={s} />)}
      </div>
    );
  }

  return (
    <PageFrame
      title={t('marketplace.title')}
      className="wf-root mk-root"
      actions={(
        <>
          <Kinds value={tab} onChange={setMarketTab} />
          <SearchField value={query} onChange={setMarketQuery} />
        </>
      )}
    >
      <div className="mk-scroll">
        {chips.length ? (
          <div className="mk-bar">
            <div role="tablist" aria-label={t('marketplace.categories')} className="mk-chips">
              <Chip on={!category} label={t('marketplace.all')} count={total} onPick={() => setMarketCategory('')} />
              {chips.map((c) => <Chip key={c.id} on={category === c.id} label={c.name} count={c.count} onPick={() => setMarketCategory(c.id)} />)}
            </div>
          </div>
        ) : null}
        {body}
      </div>
      <BotSheet slug={open?.kind === 'bot' ? open.slug : null} onClose={() => openMarketSheet(null)} />
      <SkillSheet slug={open?.kind === 'skill' ? open.slug : null} onClose={() => openMarketSheet(null)} />
    </PageFrame>
  );
}

/** Bots or Skills: segments on a track, in the header */
function Kinds({ value, onChange }: { value: MarketTab; onChange: (v: MarketTab) => void }) {
  const t = useT();
  const options: { value: MarketTab; label: string }[] = [{ value: 'bots', label: t('marketplace.bots') }, { value: 'skills', label: t('marketplace.skills') }];
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    onChange(value === 'bots' ? 'skills' : 'bots');
  };
  return (
    <div role="radiogroup" aria-label={t('marketplace.title')} onKeyDown={onKey} className={SEGMENT_TRACK}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange(o.value)} className={cn(SEGMENT, 'h-6 px-3 text-ui', on ? 'text-fg' : 'text-muted hover:text-fg')}>
            {on ? <SegmentChip /> : null}
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <label className="mk-search">
      <Icon icon={Search} size={14} className="shrink-0" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.preventDefault(); onChange(''); } }}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        placeholder={t('common.search')}
        aria-label={t('common.search')}
      />
    </label>
  );
}

/** a category: the Library's type chip, filled while picked */
function Chip({ on, label, count, onPick }: { on: boolean; label: string; count: number; onPick: () => void }) {
  return (
    <button type="button" role="tab" aria-selected={on} onClick={onPick} className={cn(SEGMENT, 'h-6 shrink-0 px-2.5 text-copy', on ? 'font-medium text-fg' : 'font-normal text-muted hover:bg-[color-mix(in_srgb,var(--wf-fg)_6%,transparent)] hover:text-fg')}>
      {on ? <SegmentChip raised={false} /> : null}
      <span className="relative">{label}</span>
      <span className={cn('relative tabular-nums', on ? 'text-fg-2' : 'text-muted/80')}>{count}</span>
    </button>
  );
}

/** a card: its picture, name and one line, then who made it and Add; the card opens its sheet */
function Card({ name, line, meta, thumb, style, onOpen }: { name: string; line: string; meta: string; thumb: ReactNode; style?: CSSProperties; onOpen: () => void }) {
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
        <Button size="xs" variant="secondary" icon={Plus} onClick={onOpen} aria-label={`${t('prefs.common.add')} ${name}`}>{t('prefs.common.add')}</Button>
      </div>
    </article>
  );
}

function BotCard({ bot: b }: { bot: DirectoryBot }) {
  const t = useT();
  return (
    <Card
      name={b.name}
      line={b.description}
      meta={b.author.name ? t('bots.preview.by', { name: b.author.name }) : ''}
      style={{ '--mk-tone': b.look.color } as CSSProperties}
      thumb={<BotAvatar shape={b.look.shape} color={b.look.color} size={56} still />}
      onOpen={() => openMarketSheet({ kind: 'bot', slug: b.slug })}
    />
  );
}

function SkillCard({ skill: s }: { skill: MarketSkill }) {
  const t = useT();
  return (
    <Card
      name={s.name}
      line={s.line}
      meta={s.author.name ? t('bots.preview.by', { name: s.author.name }) : ''}
      style={{ '--mk-tone': s.color } as CSSProperties}
      thumb={<span className="mk-skill-name">{s.name}</span>}
      onOpen={() => openMarketSheet({ kind: 'skill', slug: s.slug })}
    />
  );
}

/** grey cards while a list is on its way the first time */
function Loading() {
  const t = useT();
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="mk-grid ab-skeleton">
      {Array.from({ length: 6 }, (_, i) => <div key={i} className="mk-card mk-ghost" />)}
    </div>
  );
}
