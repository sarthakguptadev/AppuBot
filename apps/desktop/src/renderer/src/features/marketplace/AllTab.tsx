// The Marketplace's All, where it opens: the recommended apps, then a few apps, bots and skills, each kind with the way
// to its tab. A search shows what matches in each kind instead. A kind with nothing to show is left out; one that
// couldn't be read says so in its own section.
import { useId, useRef, type ReactNode } from 'react';
import { AlertCircle, ArrowRight, Search } from '../../components/ui/icons';
import { Button, EmptyState, Icon } from '../../components/ui';
import { refreshDirectory, refreshSkills, useDirectory, useSkillsIndex } from '../../lib/directory';
import { useT } from '../../lib/i18n';
import { AppItem, Recommended, useAppsHere, useAppsList, useRecommended, useSettled } from './AppsTab';
import { KINDS, type Kind } from './kinds';
import { BotRow, Loading, SkillRow } from './MarketRow';
import { clearMarketSearch, filterBots, filterSkills, setMarketTab } from './marketplaceStore';

const SHOWN = 6;

interface Part { kind: Kind; state: 'loading' | 'failed' | 'ready'; rows: ReactNode[]; total: number; retry: () => void }

export function AllTab({ query }: { query: string }) {
  const t = useT();
  useAppsHere();
  const searching = !!query.trim();
  const list = useAppsList(useSettled(query), '');
  // the last answer stays while the next search is on its way, so the sections under it don't jump
  const last = useRef(list);
  if (!list.loading) last.current = list;
  const apps = last.current;
  const { picks } = useRecommended();
  const bots = useDirectory();
  const skills = useSkillsIndex();

  const others = searching ? apps.toolkits : apps.toolkits.filter((a) => !picks.some((p) => p.slug === a.slug));
  const foundBots = bots.index ? filterBots(bots.index, query, '') : [];
  const foundSkills = skills.index ? filterSkills(skills.index, query, '') : [];
  const parts: Part[] = [
    { kind: 'apps', state: apps.toolkits.length ? 'ready' : apps.loading ? 'loading' : apps.error ? 'failed' : 'ready', rows: others.slice(0, SHOWN).map((a) => <AppItem key={a.slug} toolkit={a} />), total: others.length, retry: apps.reload },
    { kind: 'bots', state: bots.index ? 'ready' : bots.failed ? 'failed' : 'loading', rows: foundBots.slice(0, SHOWN).map((b) => <BotRow key={b.slug} bot={b} />), total: foundBots.length, retry: () => void refreshDirectory() },
    { kind: 'skills', state: skills.index ? 'ready' : skills.failed ? 'failed' : 'loading', rows: foundSkills.slice(0, SHOWN).map((s) => <SkillRow key={s.slug} skill={s} />), total: foundSkills.length, retry: () => void refreshSkills() },
  ];
  const shown = parts.filter((p) => p.state !== 'ready' || p.rows.length);

  if (!shown.length) {
    return <EmptyState icon={Search} title={t('marketplace.empty')} action={<Button size="sm" onClick={clearMarketSearch}>{t('apps.view.clear')}</Button>} className="py-16" />;
  }
  if (parts.every((p) => p.state === 'failed')) {
    return <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={() => parts.forEach((p) => p.retry())}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  }
  return (
    <>
      {searching ? null : <Recommended />}
      {shown.map((p) => (
        <Section key={p.kind} kind={p.kind} more={p.state === 'ready' && (!searching || p.total > SHOWN)}>
          {p.state === 'loading' ? <Loading rows={SHOWN} /> : p.state === 'failed' ? (
            <div className="mk-failed">{t('marketplace.failed')}<Button size="xs" variant="secondary" onClick={p.retry}>{t('workflows.tryAgain')}</Button></div>
          ) : <div className="mk-grid">{p.rows}</div>}
        </Section>
      ))}
    </>
  );
}

/** a kind's section: its icon and name, and See all, which goes to its tab with the search kept */
function Section({ kind, more, children }: { kind: Kind; more: boolean; children: ReactNode }) {
  const t = useT();
  const id = useId();
  const { icon, label, tone } = KINDS[kind];
  return (
    <section aria-labelledby={id} className="mk-section">
      <div className="mk-head">
        <h2 id={id} className="mk-heading"><Icon icon={icon} size={16} className={tone} />{t(label)}</h2>
        {more ? (
          <button type="button" onClick={() => setMarketTab(kind)} aria-label={`${t('marketplace.seeAll')}: ${t(label)}`} className="mk-all ab-pill squircle">
            {t('marketplace.seeAll')}<Icon icon={ArrowRight} size={14} />
          </button>
        ) : null}
      </div>
      {children}
    </section>
  );
}
