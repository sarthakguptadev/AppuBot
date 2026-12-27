// The Marketplace: every bot and skill on appu.bot and every app a bot can use, in the rail beside Workflows. Its top
// row picks All, Bots, Skills or Apps and searches; All has some of each (AllTab), the others their categories as chips
// on a bar that stays put (as many as fit, the rest under More), then every item as a row. A row opens its sheet
// (BotSheet, SkillSheet, AppSheet), where Add brings it in; a bot's or skill's own Add opens the same sheet, an app's
// connects it; a bot already added from here, or a skill a bot has, says Added. A site Add opens a sheet here too
// (marketplaceStore.ts), so nothing is added before Add.
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { AlertCircle, Search } from '../../components/ui/icons';
import { Button, EmptyState, Icon, cn } from '../../components/ui';
import { SEGMENT, SegmentChip } from '../../components/ui/Tabs';
import { PageFrame } from '../../components/layout/PageHeader';
import { useStartRead } from '../../components/layout/StartScreen';
import { useEscapeClosesPage } from '../../components/layout/pageEscape';
import { refreshDirectory, refreshSkills, useDirectory, useSkillsIndex } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { categoryChips, clearMarketSearch, filterBots, filterSkills, openMarketSheet, setMarketQuery, setMarketTab, useMarketplace, type MarketTab } from './marketplaceStore';
import { AllTab } from './AllTab';
import { AppSheet } from './AppSheet';
import { AppsTab } from './AppsTab';
import { BotSheet } from './BotSheet';
import { TAB_LOOKS } from './kinds';
import { BotRow, CategoryChips, Loading, SkillRow } from './MarketRow';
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
  useStartRead('marketplace', tab !== 'all' || !!(bots.index || bots.failed));
  const chips = useMemo(() => categoryChips(tab, bots.index, skills.index), [tab, bots.index, skills.index]);
  const total = tab === 'bots' ? bots.index?.bots.length ?? 0 : skills.index?.skills.length ?? 0;
  const shownBots = useMemo(() => (bots.index ? filterBots(bots.index, query, category) : []), [bots.index, query, category]);
  const shownSkills = useMemo(() => (skills.index ? filterSkills(skills.index, query, category) : []), [skills.index, query, category]);
  const count = tab === 'bots' ? shownBots.length : shownSkills.length;

  let body;
  if (tab === 'all') {
    body = <AllTab query={query} />;
  } else if (tab === 'apps') {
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
          ? shownBots.map((b) => <BotRow key={b.slug} bot={b} />)
          : shownSkills.map((s) => <SkillRow key={s.slug} skill={s} />)}
      </div>
    );
  }

  return (
    <PageFrame
      bare
      titleHidden
      title={t('marketplace.title')}
      className="mk-root"
      computer
      tabs={<Kinds value={tab} onChange={setMarketTab} />}
      actions={<SearchField value={query} onChange={setMarketQuery} />}
    >
      <div className="mk-scroll">
        {chips.length ? (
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

const TABS: readonly MarketTab[] = ['all', 'bots', 'skills', 'apps'];

/** All, Bots, Skills or Apps, at the top row's start; ← → Home End move between them */
function Kinds({ value, onChange }: { value: MarketTab; onChange: (v: MarketTab) => void }) {
  const t = useT();
  const row = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const step = (e.key === 'ArrowRight') === (document.dir !== 'rtl') ? 1 : -1;
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : (TABS.indexOf(value) + step + TABS.length) % TABS.length;
    onChange(TABS[to]!);
    row.current?.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };
  return (
    <div ref={row} role="tablist" aria-label={t('marketplace.title')} onKeyDown={onKey} className="mk-kinds">
      {TABS.map((v) => {
        const on = v === value;
        const { icon, label, tone } = TAB_LOOKS[v];
        return (
          <button key={v} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(v)} className={cn(SEGMENT, 'h-8 shrink-0 px-3 text-copy font-medium', on ? 'text-fg' : 'text-muted hover:bg-[var(--page-hover)] hover:text-fg')}>
            {on ? <SegmentChip raised={false} /> : null}
            <Icon icon={icon} size={16} className={cn('relative', tone)} />
            <span className="relative">{t(label)}</span>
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
