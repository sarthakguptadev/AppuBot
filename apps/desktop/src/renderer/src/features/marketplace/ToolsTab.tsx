// The Marketplace's Tools: work a bot has another service do, each call paid with Usage Credits. A row says what one
// costs; Add gives it to the person's bots. The list is the cloud's own (toolsData.ts), page by page
// as it scrolls; without a paid plan the rows show and Add opens the plans.
import type { PaidTool } from '@appubot/protocol';
import { toolPriceLine } from '@appubot/chat-core';
import { AlertCircle, BarChart3, Globe, ImageIcon, Lock, Search, ShieldCheck, Users, Wrench } from '../../components/ui/icons';
import { Button, EmptyState, Icon } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { ROW_ADDED, ROW_BUTTON } from '../apps/AppRow';
import { More, useSettled } from './AppsTab';
import { CategoryChips, ItemRow, Loading } from './MarketRow';
import { clearMarketSearch, openMarketSheet } from './marketplaceStore';
import { setTool, usePaidTools, useTools } from './toolsData';

/** the service's categories by what they are about; one it adds later has the plain mark */
const ICONS = { 'lead-generation': Users, 'social-market-intelligence': Globe, 'seo-geo': BarChart3, 'content-creation': ImageIcon, 'compliance-finance': ShieldCheck };

/** a tool's picture: its category's mark on a plain tile (40px in a row, 56 in its sheet) */
export function ToolTile({ category, size = 40 }: { category: string; size?: number }) {
  return (
    <span style={{ width: size, height: size, borderRadius: size / 4 }} className="squircle flex shrink-0 items-center justify-center border border-[var(--ab-hairline)] bg-surface-2 text-fg-2">
      <Icon icon={ICONS[category as keyof typeof ICONS] ?? Wrench} size={size / 2} />
    </span>
  );
}

export const useToolsList = (q: string, category: string) => useTools({ ...(q ? { search: q } : {}), ...(category ? { category } : {}) });

export function ToolsTab({ query, category }: { query: string; category: string }) {
  const t = useT();
  const q = useSettled(query);
  const list = useToolsList(q, category);
  if (list.error && !list.tools.length) {
    return <EmptyState icon={AlertCircle} title={t('marketplace.failed')} action={<Button size="sm" onClick={list.reload}>{t('workflows.tryAgain')}</Button>} className="h-full" />;
  }
  if (!list.tools.length && list.loading) return <Loading />;
  if (!list.tools.length) {
    return <EmptyState icon={Search} title={t('marketplace.empty')} action={q || category ? <Button size="sm" onClick={clearMarketSearch}>{t('apps.view.clear')}</Button> : undefined} className="py-16" />;
  }
  return (
    <>
      <div className="mk-grid">{list.tools.map((x) => <ToolItem key={x.slug} tool={x} />)}</div>
      {list.hasMore ? <More loading={list.loading} onMore={list.loadMore} /> : null}
    </>
  );
}

/** the tools' categories, after the kinds' chips */
export function ToolCategories({ value }: { value: string }) {
  const { categories } = useTools({ limit: 1 });
  return <CategoryChips categories={categories} value={value} />;
}

export function ToolItem({ tool: x }: { tool: PaidTool }) {
  const t = useT();
  const added = usePaidTools((s) => s.added.includes(x.slug));
  const locked = usePaidTools((s) => s.locked);
  const open = () => openMarketSheet({ kind: 'tool', slug: x.slug });
  const add = `${t('prefs.common.add')} ${x.name}`;
  return (
    <ItemRow
      name={x.name}
      line={toolPriceLine(x)}
      whole
      tile={<ToolTile category={x.category} />}
      onOpen={open}
      action={added ? <button type="button" onClick={open} aria-label={`${t('apps.row.added')}: ${x.name}`} className={ROW_ADDED}>{t('apps.row.added')}</button>
        : locked ? <button type="button" aria-disabled onClick={() => ui.openPlans()} aria-label={add} className={`${ROW_BUTTON} opacity-40`}><Icon icon={Lock} size={12} />{t('prefs.common.add')}</button>
          : <button type="button" onClick={() => void setTool(x, true)} aria-label={add} className={ROW_BUTTON}>{t('prefs.common.add')}</button>}
    />
  );
}
