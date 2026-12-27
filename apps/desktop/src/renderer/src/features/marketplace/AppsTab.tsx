// The Marketplace's Apps, where Connect apps goes: the apps directory shipped with the app (`apps.catalog`), as rows.
// The categories are chips (MarketRow's CategoryChips), the header's search searches it, and the list comes
// page by page as it scrolls; with neither, the recommended apps come first. A row's Add is the app's own
// connect flow (`startConnect`); a connected app shows Added, with its menu. At the bar's end, how many apps are
// connected leads to them (ConnectedApps.tsx): the bots that may use each, and each one's accounts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { connectedSlugs } from '@appubot/chat-core';
import { isDirectApp, type AppConnection, type AppToolkit } from '@appubot/protocol';
import { AlertCircle, Plus, RefreshCw, Search } from '../../components/ui/icons';
import { Button, EmptyState, Spinner, cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { AllAppsLink, ConnectedApps, ConnectedLink, Problem, Trouble } from '../apps/ConnectedApps';
import { AppAction, AppLogo } from '../apps/AppRow';
import { RECOMMENDED, clearCatalogCache, loadConnections, startConnect, useAppsLive, useAppsUi, useCatalog, type CatalogList } from '../apps/appsData';
import { CategoryChips, ItemRow, Loading } from './MarketRow';
import { clearMarketSearch, openMarketSheet, setMarketAppsView, useMarketplace } from './marketplaceStore';

const PAGE = 60;
const RECOMMENDED_SHOWN = 4;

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
  if (conns.some((c) => c.status === 'ACTIVE') || pending || signingIn || starting || (t.authKind === 'none' && !isDirectApp(t.slug))) return <AppAction toolkit={t} conns={conns} pill={size === 'xs'} />;
  const label = conns.length ? tr('apps.row.reconnect') : t.authKind === 'oauth' || isDirectApp(t.slug) ? tr('apps.row.add') : tr('apps.row.connect');
  return (
    <Button size={size} variant={size === 'xs' ? 'secondary' : 'primary'} icon={size === 'xs' ? (conns.length ? RefreshCw : Plus) : undefined} className={cn(size === 'xs' && !conns.length && 'mk-add')} onClick={() => void startConnect(t)} aria-label={`${label} ${t.name}`}>
      {label}
    </Button>
  );
}

/** the apps' status and connections kept current, and the directory asked for again on another account (it has other connections) */
export function useAppsHere(): void {
  useAppsLive();
  const account = useStore((s) => s.apps?.account);
  const was = useRef(account);
  useEffect(() => {
    if (was.current === account) return;
    was.current = account;
    clearCatalogCache();
  }, [account]);
}

/** the search once typing pauses */
export function useSettled(query: string): string {
  const [q, setQ] = useState(query.trim());
  useEffect(() => {
    const id = setTimeout(() => setQ(query.trim()), 250);
    return () => clearTimeout(id);
  }, [query]);
  return q;
}

export const useAppsList = (q: string, category: string): CatalogList => useCatalog({ ...(q ? { search: q } : {}), ...(category ? { category } : {}), limit: PAGE });

export function AppsTab({ query, category }: { query: string; category: string }) {
  const t = useT();
  useAppsHere();
  const view = useMarketplace((s) => s.appsView);
  const connsError = useAppsUi((s) => s.connectionsError);
  const q = useSettled(query);
  // the whole directory's size and categories, for the chips
  const all = useCatalog({ limit: 1 });
  const list = useAppsList(q, category);
  const connected = view === 'connected';

  let body;
  if (connected) {
    body = <ConnectedApps />;
  } else if (list.error && !list.toolkits.length) {
    body = <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={list.reload}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  } else if (!list.toolkits.length && list.loading) {
    body = <Loading />;
  } else if (!list.toolkits.length) {
    body = <EmptyState icon={Search} title={t('marketplace.empty')} action={q || category ? <Button size="sm" onClick={clearMarketSearch}>{t('apps.view.clear')}</Button> : undefined} className="py-16" />;
  } else {
    const grid = (
      <div className="mk-grid">
        {list.toolkits.map((a) => <AppItem key={a.slug} toolkit={a} />)}
      </div>
    );
    body = (
      <>
        {q || category ? grid : (
          <>
            <Recommended />
            <section className="mk-section">
              <h2 className="mk-heading">{t('apps.view.allApps')}</h2>
              {grid}
            </section>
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
          {connected ? <AllAppsLink onClick={() => setMarketAppsView('browse')} /> : <CategoryChips categories={all.categories} total={all.total} value={category} />}
          {connected ? null : <ConnectedLink onClick={() => setMarketAppsView('connected')} />}
        </div>
      ) : null}
      <div className="mk-notes"><Trouble />{connsError ? <Problem text={t('apps.view.connsError', { error: connsError })} onRetry={() => void loadConnections()} /> : null}</div>
      {body}
    </>
  );
}

/** the popular apps not connected yet, the first few */
export function useRecommended(): { picks: AppToolkit[]; loading: boolean } {
  const { toolkits, loading } = useCatalog({ slugs: RECOMMENDED });
  const conns = useAppsUi((s) => s.connections);
  const picks = useMemo(() => {
    const on = connectedSlugs(conns);
    return toolkits.filter((a) => !on.includes(a.slug)).slice(0, RECOMMENDED_SHOWN);
  }, [toolkits, conns]);
  return { picks, loading };
}

export function Recommended() {
  const t = useT();
  const { picks, loading } = useRecommended();
  if (!loading && !picks.length) return null;
  return (
    <section className="mk-section">
      <h2 className="mk-heading">{t('marketplace.recommended')}</h2>
      {loading ? <Loading rows={RECOMMENDED_SHOWN} /> : <div className="mk-grid">{picks.map((a) => <AppItem key={a.slug} toolkit={a} />)}</div>}
    </section>
  );
}

export function AppItem({ toolkit: a }: { toolkit: AppToolkit }) {
  return (
    <ItemRow
      name={a.name}
      line={a.description || a.slug}
      tile={<AppLogo toolkit={a} size={42} square />}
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
