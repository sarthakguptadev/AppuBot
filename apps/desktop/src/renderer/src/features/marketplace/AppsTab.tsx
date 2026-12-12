// The Marketplace's Apps, where Connect apps goes: the apps directory shipped with the app (`apps.catalog`), as cards.
// The categories are chips (as many as fit, the rest under More), the header's search searches it, and the list comes
// page by page as it scrolls; with neither, the apps recommended for you come first. A card's Add is the app's own
// connect flow (`startConnect`); a connected app shows Added, with its menu. At the bar's end, how many apps are
// connected leads to them (ConnectedApps.tsx): the bots that may use each, and each one's accounts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { isDirectApp, type AppCategory, type AppConnection, type AppToolkit } from '@appubot/protocol';
import { AlertCircle, ChevronDown, Plus, Search } from '../../components/ui/icons';
import { Button, EmptyState, Icon, Menu, Spinner, cn } from '../../components/ui';
import { SEGMENT } from '../../components/ui/Tabs';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { AllAppsLink, ConnectedApps, ConnectedLink, Problem, Trouble } from '../apps/ConnectedApps';
import { AppAction, AppLogo } from '../apps/AppRow';
import { RECOMMENDED, clearCatalogCache, loadConnections, startConnect, useAppsLive, useAppsUi, useCatalog, useConnectedApps } from '../apps/appsData';
import { useChipFit } from '../apps/chips';
import { Card, Chip, Loading } from './MarketCard';
import { openMarketSheet, setMarketAppsView, setMarketCategory, useMarketplace } from './marketplaceStore';

const PAGE = 60;
/** a card's least width and the gap between cards (marketplace.css `.mk-grid`) */
const CARD_MIN = 232;
const CARD_GAP = 16;
const CHIP_GAP = 4;
/** the More chip and the gap before it */
const MORE_ROOM = 84;

/** an app's accounts, from the connections read so far */
export function useAppConns(slug: string): AppConnection[] {
  const conns = useAppsUi((s) => s.connections);
  return useMemo(() => (conns ?? []).filter((c) => c.slug === slug), [conns, slug]);
}

/** Add (or Connect) while nothing is connected: the app's connect flow; otherwise the Apps row's own action */
export function AppCardAction({ toolkit: t, size = 'xs' }: { toolkit: AppToolkit; size?: 'xs' | 'md' }) {
  const tr = useT();
  const conns = useAppConns(t.slug);
  const pending = useStore((s) => !!s.apps?.pending.includes(t.slug));
  const forThis = useAppsUi((s) => s.afterSignIn?.slug === t.slug);
  const signingIn = useStore((s) => !!s.apps?.signingIn) && forThis;
  const starting = useAppsUi((s) => !!s.starting[t.slug]);
  if (conns.length || pending || signingIn || starting || (t.authKind === 'none' && !isDirectApp(t.slug))) return <AppAction toolkit={t} conns={conns} />;
  const label = t.authKind === 'oauth' || isDirectApp(t.slug) ? tr('apps.row.add') : tr('apps.row.connect');
  return (
    <Button size={size} variant={size === 'xs' ? 'secondary' : 'primary'} icon={size === 'xs' ? Plus : undefined} onClick={() => void startConnect(t)} aria-label={`${label} ${t.name}`}>
      {label}
    </Button>
  );
}

export function AppsTab({ query, category }: { query: string; category: string }) {
  const t = useT();
  useAppsLive();
  const view = useMarketplace((s) => s.appsView);
  const account = useStore((s) => s.apps?.account);
  const connsError = useAppsUi((s) => s.connectionsError);
  // another account has other connections: the directory is asked for again
  const was = useRef(account);
  useEffect(() => {
    if (was.current === account) return;
    was.current = account;
    clearCatalogCache();
  }, [account]);
  const [q, setQ] = useState(query.trim());
  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);
  // the whole directory's size and categories, for the chips
  const all = useCatalog({ limit: 1 });
  const list = useCatalog({ ...(q ? { search: q } : {}), ...(category ? { category } : {}), limit: PAGE });
  const names = useMemo(() => new Map(all.categories.map((c) => [c.id, c.name])), [all.categories]);
  const connected = view === 'connected';

  let body;
  if (connected) {
    body = <ConnectedApps />;
  } else if (list.error && !list.toolkits.length) {
    body = <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={list.reload}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  } else if (!list.toolkits.length && list.loading) {
    body = <Loading />;
  } else if (!list.toolkits.length) {
    body = <EmptyState icon={Search} title={t('marketplace.empty')} className="py-16" />;
  } else {
    const grid = (
      <div className="mk-grid">
        {list.toolkits.map((a) => <AppCard key={a.slug} toolkit={a} category={names.get(a.categories[0] ?? '') ?? ''} />)}
      </div>
    );
    body = (
      <>
        {q || category ? grid : (
          <>
            <Recommended names={names} />
            <h3 className="mk-heading">{t('apps.view.allApps')}</h3>
            {grid}
          </>
        )}
        {list.hasMore ? <More loading={list.loading} onMore={list.loadMore} /> : null}
      </>
    );
  }

  return (
    <>
      {connected || all.categories.length ? (
        <div className="mk-bar mk-apps-bar">
          {connected ? <AllAppsLink onClick={() => setMarketAppsView('browse')} /> : <Categories categories={all.categories} total={all.total} value={category} />}
          {connected ? null : <ConnectedLink onClick={() => setMarketAppsView('connected')} />}
        </div>
      ) : null}
      <div className="mk-notes"><Trouble />{connsError ? <Problem text={t('apps.view.connsError', { error: connsError })} onRetry={() => void loadConnections()} /> : null}</div>
      {body}
    </>
  );
}

/** the popular apps not connected yet, one row of them (as many as fit across) before the whole list */
function Recommended({ names }: { names: Map<string, string> }) {
  const t = useT();
  const picks = useCatalog({ slugs: RECOMMENDED });
  const { slugs, loading } = useConnectedApps();
  const ref = useRef<HTMLDivElement>(null);
  const [across, setAcross] = useState(4);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAcross(Math.max(1, Math.floor((el.clientWidth + CARD_GAP) / (CARD_MIN + CARD_GAP)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [picks.loading, loading]);
  if (picks.loading || loading) return null;
  const shown = picks.toolkits.filter((a) => !slugs.includes(a.slug)).slice(0, across);
  if (!shown.length) return null;
  return (
    <>
      <h3 className="mk-heading">{t('apps.view.recommended')}</h3>
      <div ref={ref} className="mk-grid">
        {shown.map((a) => <AppCard key={a.slug} toolkit={a} category={names.get(a.categories[0] ?? '') ?? ''} />)}
      </div>
    </>
  );
}

function AppCard({ toolkit: a, category }: { toolkit: AppToolkit; category: string }) {
  return (
    <Card
      name={a.name}
      line={a.description || a.slug}
      meta={category}
      thumb={<AppLogo toolkit={a} size={56} />}
      onOpen={() => openMarketSheet({ kind: 'app', slug: a.slug })}
      action={<AppCardAction toolkit={a} />}
    />
  );
}

/** the next page once the end of the list scrolls near, and a button for it too */
function More({ loading, onMore }: { loading: boolean; onMore: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) onMore(); }, { rootMargin: '480px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [onMore]);
  return (
    <div ref={ref} className="flex justify-center py-4">
      {loading ? <Spinner size={16} className="text-muted" /> : <Button size="sm" variant="ghost" onClick={onMore}>{t('apps.view.more')}</Button>}
    </div>
  );
}

/** "All" and the directory's categories, as many as fit on the line, the rest under More (a pick from it moves to the front) */
function Categories({ categories, total, value }: { categories: AppCategory[]; total?: number; value: string }) {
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
