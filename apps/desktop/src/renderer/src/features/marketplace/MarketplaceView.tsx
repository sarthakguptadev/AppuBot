// The Marketplace: every bot and skill on appu.bot and every app a bot can use, in the rail beside Workflows. The
// header picks Bots, Skills or Apps and searches; under it, the categories as chips on a bar that stays put (as many as
// fit, the rest under More), then the cards. A card opens its sheet (BotSheet, SkillSheet, AppSheet), where Add brings
// it in; a bot's or skill's own Add opens the same sheet, an app's connects it; a bot already added from here, or a
// skill a bot has, says Added, with those bots. A site Add opens a sheet here too (marketplaceStore.ts), so nothing is
// added before Add.
import { useEffect, useMemo, type KeyboardEvent } from 'react';
import type { Bot, DirectoryBot, MarketSkill } from '@appubot/protocol';
import { AlertCircle, Search } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, Tooltip, cn } from '../../components/ui';
import { SEGMENT, SEGMENT_TRACK, SegmentChip } from '../../components/ui/Tabs';
import { PageFrame, PageHistoryNav } from '../../components/layout/PageHeader';
import { useEscapeClosesPage } from '../../components/layout/pageEscape';
import { refreshDirectory, refreshSkills, useDirectory, useSkillsIndex } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { botsFromMarket, botsWithSkill, categoryChips, clearMarketSearch, filterBots, filterSkills, openMarketSheet, setMarketQuery, setMarketTab, useMarketplace, type MarketTab } from './marketplaceStore';
import { AppSheet } from './AppSheet';
import { AppsTab } from './AppsTab';
import { BotSheet } from './BotSheet';
import { Art, SkillName, useBotLook, useSkillLook } from './CardArt';
import { Card, CategoryChips, Loading } from './MarketCard';
import { SkillSheet } from './SkillSheet';
import './marketplace.css';

export function MarketplaceView() {
  const t = useT();
  const { tab, query, category, open } = useMarketplace();
  const bots = useDirectory();
  const skills = useSkillsIndex();
  // each list is read again whenever the page opens (the last one shows meanwhile)
  useEffect(() => { void refreshDirectory(); void refreshSkills(); }, []);
  // Escape goes back to the chat (a sheet open takes its own Escape first)
  useEscapeClosesPage();
  const list = tab === 'bots' ? bots : skills;
  const chips = useMemo(() => categoryChips(tab, bots.index, skills.index), [tab, bots.index, skills.index]);
  const total = tab === 'bots' ? bots.index?.bots.length ?? 0 : skills.index?.skills.length ?? 0;
  const shownBots = useMemo(() => (bots.index ? filterBots(bots.index, query, category) : []), [bots.index, query, category]);
  const shownSkills = useMemo(() => (skills.index ? filterSkills(skills.index, query, category) : []), [skills.index, query, category]);
  const count = tab === 'bots' ? shownBots.length : shownSkills.length;

  let body;
  if (tab === 'apps') {
    body = <AppsTab query={query} category={category} />;
  } else if (!list.index && list.failed) {
    body = <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={() => void (tab === 'bots' ? refreshDirectory() : refreshSkills())}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  } else if (!list.index) {
    body = <Loading />;
  } else if (!count) {
    body = <EmptyState icon={Search} title={t('marketplace.empty')} action={query.trim() || category ? <Button size="sm" onClick={clearMarketSearch}>{t('apps.view.clear')}</Button> : undefined} className="py-16" />;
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
      className="mk-root"
      lead={<PageHistoryNav />}
      actions={(
        <>
          <Kinds value={tab} onChange={setMarketTab} />
          <SearchField value={query} onChange={setMarketQuery} />
        </>
      )}
    >
      <div className="mk-scroll">
        {tab !== 'apps' && chips.length ? (
          <div className="mk-bar">
            <CategoryChips key={tab} categories={chips} total={total} value={category} />
          </div>
        ) : null}
        {body}
      </div>
      <BotSheet slug={open?.kind === 'bot' ? open.slug : null} onClose={() => openMarketSheet(null)} />
      <SkillSheet slug={open?.kind === 'skill' ? open.slug : null} onClose={() => openMarketSheet(null)} />
      <AppSheet slug={open?.kind === 'app' ? open.slug : null} onClose={() => openMarketSheet(null)} />
    </PageFrame>
  );
}

const TABS: readonly MarketTab[] = ['bots', 'skills', 'apps'];

/** Bots, Skills or Apps: segments on a track, in the header */
function Kinds({ value, onChange }: { value: MarketTab; onChange: (v: MarketTab) => void }) {
  const t = useT();
  const label = { bots: t('marketplace.bots'), skills: t('marketplace.skills'), apps: t('marketplace.apps') };
  const options = TABS.map((v) => ({ value: v, label: label[v] }));
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = (e.key === 'ArrowRight') === (document.dir !== 'rtl') ? 1 : -1;
    onChange(TABS[(TABS.indexOf(value) + step + TABS.length) % TABS.length]!);
  };
  return (
    <div role="radiogroup" aria-label={t('marketplace.title')} onKeyDown={onKey} className={SEGMENT_TRACK}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => onChange(o.value)} className={cn(SEGMENT, 'h-[22px] px-3 text-ui', on ? 'text-fg' : 'text-muted hover:text-fg')}>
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

function BotCard({ bot: b }: { bot: DirectoryBot }) {
  const t = useT();
  const bots = useStore((st) => st.bots);
  const on = useMemo(() => botsFromMarket(bots, b.slug), [bots, b.slug]);
  const open = () => openMarketSheet({ kind: 'bot', slug: b.slug });
  const look = useBotLook(b.slug, b.look.color);
  return (
    <Card
      name={b.name}
      line={b.description}
      meta={b.author.name ? t('bots.preview.by', { name: b.author.name }) : ''}
      thumb={<Art seed={b.slug} look={look}><BotAvatar shape={b.look.shape} color={b.look.color} size={50} still /></Art>}
      onOpen={open}
      action={on.length ? <Added bots={on} label={on.map((x) => x.name).join(', ')} onOpen={open} /> : undefined}
    />
  );
}

function SkillCard({ skill: s }: { skill: MarketSkill }) {
  const t = useT();
  const bots = useStore((st) => st.bots);
  const skills = useStore((st) => st.skills);
  const on = useMemo(() => {
    const ids = botsWithSkill(skills, s.slug);
    return bots.filter((b) => ids.includes(b.id));
  }, [bots, skills, s.slug]);
  const open = () => openMarketSheet({ kind: 'skill', slug: s.slug });
  const art = useSkillLook(s.slug, s.color);
  return (
    <Card
      name={s.name}
      line={s.line}
      meta={s.author.name ? t('bots.preview.by', { name: s.author.name }) : ''}
      thumb={<Art seed={art.seed} look={art.look}><SkillName name={s.name} /></Art>}
      onOpen={open}
      action={on.length ? <Added bots={on} label={t('marketplace.added', { name: on.map((b) => b.name).join(', ') })} onOpen={open} /> : undefined}
    />
  );
}

/** a bot added from here, or a skill some bots have: the bots' faces and Added (the names on hover); it opens the sheet */
function Added({ bots, label, onOpen }: { bots: Bot[]; label: string; onOpen: () => void }) {
  const t = useT();
  return (
    <Tooltip label={label}>
      <Button size="xs" variant="ghost" onClick={onOpen} aria-label={label} className="gap-1.5 text-muted">
        <span className="flex shrink-0 items-center -space-x-1">
          {bots.slice(0, 3).map((b) => <BotAvatar key={b.id} bot={b} size={16} still />)}
        </span>
        {t('apps.row.added')}
      </Button>
    </Tooltip>
  );
}
