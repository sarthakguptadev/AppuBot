// The Marketplace's Apps, where Connect apps goes: the apps directory shipped with the app (`apps.catalog`), as rows.
// The categories are chips (MarketRow's CategoryChips), the page's search searches it, and the list comes
// page by page as it scrolls; with neither, the recommended apps come first. A row's Connect is the app's own
// connect flow (`startConnect`); a connected app shows Added, with its menu. At the chips' end, how many apps are
// connected leads to them (ConnectedApps.tsx): the bots that may use each, and each one's accounts.
import { useEffect, useMemo, useRef, useState } from 'react';
import { connectedSlugs } from '@appubot/chat-core';
import { isDirectApp, type AppConnection, type AppToolkit } from '@appubot/protocol';
import { AlertCircle, Search } from '../../components/ui/icons';
import { Button, EmptyState, Spinner } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { AllAppsLink, ConnectedApps, ConnectedLink, Problem, Trouble } from '../apps/ConnectedApps';
import { AppAction, AppLogo, ROW_BUTTON } from '../apps/AppRow';
import { RECOMMENDED, clearCatalogCache, loadConnections, startConnect, useAppsLive, useAppsUi, useCatalog, type CatalogList } from '../apps/appsData';
import { CategoryChips, ItemRow, Loading, Section } from './MarketRow';
import { clearMarketSearch, openMarketSheet, setMarketAppsView, useMarketplace } from './marketplaceStore';

const PAGE = 60;
const RECOMMENDED_SHOWN = 4;

/** an app's accounts, from the connections read so far */
export function useAppConns(slug: string): AppConnection[] {
  const conns = useAppsUi((s) => s.connections);
  return useMemo(() => (conns ?? []).filter((c) => c.slug === slug), [conns, slug]);
}

/** Connect while nothing is connected: the app's connect flow; otherwise the Apps row's own action */
export function AppCardAction({ toolkit: t, size = 'xs' }: { toolkit: AppToolkit; size?: 'xs' | 'md' }) {
  const tr = useT();
  const conns = useAppConns(t.slug);
  const pending = useStore((s) => !!s.apps?.pending.includes(t.slug));
  const forThis = useAppsUi((s) => s.afterSignIn?.slug === t.slug);
  const signingIn = useStore((s) => !!s.apps?.signingIn) && forThis;
  const starting = useAppsUi((s) => !!s.starting[t.slug]);
  if (conns.some((c) => c.status === 'ACTIVE') || pending || signingIn || starting || (t.authKind === 'none' && !isDirectApp(t.slug))) return <AppAction toolkit={t} conns={conns} pill={size === 'xs'} />;
  const label = conns.length ? tr('apps.row.reconnect') : tr('apps.row.connect');
  const connect = { onClick: () => void startConnect(t), 'aria-label': `${label} ${t.name}` };
  return size === 'xs' ? <button type="button" className={ROW_BUTTON} {...connect}>{label}</button> : <Button size="md" variant="primary" {...connect}>{label}</Button>;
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
            <Section title={t('apps.view.allApps')}>
              {grid}
            </Section>
          </>
        )}
        {list.hasMore ? <More loading={list.loading} onMore={list.loadMore} /> : null}
      </>
    );
  }

  return (
    <>
      <div className="mk-notes"><Trouble />{connsError ? <Problem text={t('apps.view.connsError', { error: connsError })} onRetry={() => void loadConnections()} /> : null}</div>
      {body}
    </>
  );
}

/** what follows the kinds' chips on Apps: the categories, and the way to the connected apps (or back from them) */
export function AppCategories({ value }: { value: string }) {
  const connected = useMarketplace((s) => s.appsView === 'connected');
  const narrow = useStore((s) => s.narrow);
  const { categories } = useCatalog({ limit: 1 });
  if (connected) return <AllAppsLink onClick={() => setMarketAppsView('browse')} />;
  const chips = <CategoryChips categories={categories} value={value} />;
  const link = <ConnectedLink onClick={() => setMarketAppsView('connected')} />;
  // on a phone the chips run on sideways, so the link comes before them, in sight
  return narrow ? <>{link}{chips}</> : <>{chips}{link}</>;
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

export function Recommended({ onAll }: { onAll?: () => void }) {
  const t = useT();
  const { picks, loading } = useRecommended();
  if (!loading && !picks.length) return null;
  return (
    <Section title={t('marketplace.recommended')} onAll={onAll}>
      {loading ? <Loading rows={RECOMMENDED_SHOWN} /> : <div className="mk-grid">{picks.map((a) => <AppItem key={a.slug} toolkit={a} />)}</div>}
    </Section>
  );
}

/** what a bot can do in the app, for those with a line of our own (`marketplace.does.*`); the rest show their description, as every app's sheet does */
function useAppLine(a: AppToolkit): string {
  const t = useT();
  const key = `marketplace.does.${a.slug}`;
  const own = t(key);
  return own === key ? a.description || a.slug : own;
}

export function AppItem({ toolkit: a }: { toolkit: AppToolkit }) {
  const line = useAppLine(a);
  return (
    <ItemRow
      name={a.name}
      line={line}
      tile={<AppLogo toolkit={a} size={40} square />}
      onOpen={() => openMarketSheet({ kind: 'app', slug: a.slug })}
      action={<AppCardAction toolkit={a} />}
    />
  );
}

/** the next page once the end of the list scrolls near, and a button for it too */
export function More({ loading, onMore }: { loading: boolean; onMore: () => void }) {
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
