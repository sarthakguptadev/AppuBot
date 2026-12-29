// The Marketplace: every bot and skill on appu.bot and every app a bot can use, in the rail beside Workflows. Over the
// list, and staying put as it scrolls, the search across the page and one row of chips: All, Bots, Skills or Apps, then
// the chosen kind's categories (as many as fit, the rest under More). All has some of each kind (AllTab), the others
// every item as a row. A row opens its sheet
// (BotSheet, SkillSheet, AppSheet), where Add brings it in; a bot's or skill's own Add opens the same sheet, an app's
// connects it; a bot already added from here, or a skill a bot has, says Added. A site Add opens a sheet here too
// (marketplaceStore.ts), so nothing is added before Add.
import { useEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { AlertCircle, Search } from '../../components/ui/icons';
import { Button, EmptyState, FilterChip, Icon } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { useStartRead } from '../../components/layout/StartScreen';
import { useEscapeClosesPage } from '../../components/layout/pageEscape';
import { refreshDirectory, refreshSkills, useDirectory, useSkillsIndex } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { ComputerPicker } from '../cloud/ComputerPicker';
import { categoryChips, clearMarketSearch, filterBots, filterSkills, openMarketSheet, setMarketQuery, setMarketTab, useMarketplace, type MarketTab } from './marketplaceStore';
import { AllTab } from './AllTab';
import { AppSheet } from './AppSheet';
import { AppCategories, AppsTab } from './AppsTab';
import { BotSheet } from './BotSheet';
import { ActionSizer, BotRow, CategoryChips, Loading, SkillRow, useActionWidth } from './MarketRow';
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
  const [sizer, actionWidth] = useActionWidth();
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
    <PageFrame bare titleHidden title={t('marketplace.title')} className="mk-root">
      <div className="mk-top">
        <div className="mk-find">
          <SearchField value={query} onChange={setMarketQuery} />
          <ComputerPicker variant="page" />
        </div>
        <div className="mk-chips">
          <Kinds value={tab} onChange={setMarketTab} />
          {tab === 'apps' ? <AppCategories value={category} /> : <CategoryChips key={tab} categories={chips} value={category} />}
        </div>
      </div>
      <div className="mk-scroll" style={{ '--mk-act': actionWidth ? `${actionWidth}px` : undefined } as CSSProperties}>
        <ActionSizer of={sizer} />
        {body}
      </div>
      <BotSheet slug={open?.kind === 'bot' ? open.slug : null} onClose={() => openMarketSheet(null)} />
      <SkillSheet slug={open?.kind === 'skill' ? open.slug : null} onClose={() => openMarketSheet(null)} />
      <AppSheet slug={open?.kind === 'app' ? open.slug : null} onClose={() => openMarketSheet(null)} />
    </PageFrame>
  );
}

const TABS: readonly MarketTab[] = ['all', 'bots', 'skills', 'apps'];

/** All, Bots, Skills or Apps, at the chips' start; ← → Home End move between them */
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
    <div ref={row} role="tablist" aria-label={t('marketplace.title')} onKeyDown={onKey} className="mk-group">
      {TABS.map((v) => {
        const on = v === value;
        return <FilterChip key={v} role="tab" aria-selected={on} tabIndex={on ? 0 : -1} on={on} label={t(`marketplace.${v}`)} onClick={() => onChange(v)} />;
      })}
    </div>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <label className="mk-search">
      <Icon icon={Search} size={16} className="shrink-0" />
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
