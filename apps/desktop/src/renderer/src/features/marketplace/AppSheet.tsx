// A Marketplace app before Add: what it is and its categories, then Add, which is the app's own connect flow. Once
// connected: Added with its menu, and the bots that may use it. Opened by a link that asked to add the app (Open in
// AppuBot on its page at appu.bot), its Add starts by itself once the app and what's connected are known.
import { useEffect, useMemo } from 'react';
import { AlertCircle } from '../../components/ui/icons';
import { Button, Dialog, EmptyState, SettingsCard } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { addOnArrival, startConnect, useAppsUi, useCatalog } from '../apps/appsData';
import { useStore } from '../../lib/store';
import { useMarketplace } from './marketplaceStore';
import { AppLogo } from '../apps/AppRow';
import { BotAccess } from '../apps/BotAccess';
import { Row } from '../bots/BotPanel';
import { AppCardAction, useAppConns } from './AppsTab';

export function AppSheet({ slug, onClose }: { slug: string | null; onClose: () => void }) {
  const t = useT();
  const found = useCatalog(slug ? { slugs: [slug] } : null);
  const app = found.toolkits.find((a) => a.slug === slug);
  const names = useMemo(() => new Map(found.categories.map((c) => [c.id, c.name])), [found.categories]);
  const conns = useAppConns(slug ?? '');
  const connected = conns.some((c) => c.status === 'ACTIVE');
  const adding = useMarketplace((s) => s.appsAdd);
  const status = useStore((s) => s.apps);
  const all = useAppsUi((s) => s.connections);
  const connsFailed = useAppsUi((s) => s.connectionsError !== undefined);
  useEffect(() => {
    if (!adding || !slug || found.loading || !status) return;
    const next = addOnArrival(app, status, all, connsFailed);
    if (next === 'wait') return;
    useMarketplace.setState({ appsAdd: false });
    if (next === 'add' && app) void startConnect(app);
  }, [adding, slug, found.loading, app, status, all, connsFailed]);

  let body;
  if (!app) {
    body = found.loading ? null : <EmptyState icon={AlertCircle} title={t('marketplace.notFound')} className="h-full" />;
  } else {
    const cats = app.categories.map((id) => names.get(id)).filter(Boolean).join(', ');
    body = (
      <div className="flex flex-col gap-3 pb-1">
        <div className="flex items-center gap-3.5 px-0.5 pt-1 pb-1">
          <AppLogo toolkit={app} size={56} />
          <div className="min-w-0 flex-1">
            <div dir="auto" className="truncate text-title font-semibold tracking-ui text-fg">{app.name}</div>
            {connected ? <BotAccess toolkit={app} /> : cats ? <div dir="auto" className="truncate text-ui text-muted">{cats}</div> : null}
          </div>
        </div>
        {app.description ? <p dir="auto" className="selectable px-0.5 text-copy leading-normal text-muted">{app.description}</p> : null}
        {cats && connected ? (
          <SettingsCard className="@container shrink-0">
            <Row label={t('marketplace.category')}><span className="min-w-0 truncate text-ui text-muted">{cats}</span></Row>
          </SettingsCard>
        ) : null}
      </div>
    );
  }

  return (
    <Dialog
      open={!!slug}
      onClose={onClose}
      size="sm"
      className="w-[520px]"
      title={t('marketplace.app')}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{connected ? t('common.close') : t('common.cancel')}</Button>
          {app ? <AppCardAction toolkit={app} size="md" /> : null}
        </>
      )}
    >
      <div className="min-h-[160px]">{body}</div>
    </Dialog>
  );
}
