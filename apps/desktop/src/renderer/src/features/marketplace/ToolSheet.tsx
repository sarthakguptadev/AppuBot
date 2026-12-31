// A Marketplace tool: what it does and who does it, each at its price for one call, then Add, or Remove once the person's
// bots have it.
import { toolPriceLine, toolPriceText } from '@appubot/chat-core';
import { AlertCircle } from '../../components/ui/icons';
import { Button, Dialog, EmptyState, SettingsCard } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { LockedButton } from '../billing/Locked';
import { ToolTile } from './ToolsTab';
import { knownTool, setTool, usePaidTools, useTools } from './toolsData';

export function ToolSheet({ slug, onClose }: { slug: string | null; onClose: () => void }) {
  const t = useT();
  const found = useTools(slug ? { slugs: [slug] } : null);
  const known = slug ? knownTool(slug) : undefined;
  const tool = found.tools.find((x) => x.slug === slug) ?? known?.tool;
  const added = usePaidTools((s) => !!slug && s.added.includes(slug));
  const locked = usePaidTools((s) => s.locked);
  const category = found.categories.find((c) => c.id === tool?.category)?.name ?? known?.category;

  return (
    <Dialog
      open={!!slug}
      onClose={onClose}
      size="sm"
      className="w-[520px]"
      title={t('marketplace.tool')}
      footer={(
        <>
          <Button variant="secondary" onClick={onClose}>{added ? t('common.close') : t('common.cancel')}</Button>
          {!tool ? null : added ? <Button size="md" variant="secondary" onClick={() => void setTool(tool, false)}>{t('tools.remove')}</Button>
            : locked ? <LockedButton size="md" variant="primary">{t('prefs.common.add')}</LockedButton>
              : <Button size="md" variant="primary" onClick={() => void setTool(tool, true)}>{t('prefs.common.add')}</Button>}
        </>
      )}
    >
      <div className="min-h-[160px]">
        {!tool ? (found.loading ? null : <EmptyState icon={AlertCircle} title={t(found.error ? 'marketplace.failed' : 'marketplace.notFound')} className="h-full" />) : (
          <div className="flex flex-col gap-3 pb-1">
            <div className="flex items-center gap-3.5 px-0.5 pt-1 pb-1">
              <ToolTile category={tool.category} size={56} />
              <div className="min-w-0 flex-1">
                <div dir="auto" className="text-title font-semibold tracking-ui text-fg">{tool.name}</div>
                {category ? <div dir="auto" className="truncate text-ui text-muted">{category}</div> : null}
              </div>
            </div>
            {tool.about ? <p dir="auto" className="selectable px-0.5 text-copy text-muted">{tool.about}</p> : null}
            {!tool.providers ? <div className="px-0.5 text-ui text-muted tabular-nums">{toolPriceLine(tool)}</div> : (
              <SettingsCard className="@container shrink-0">
                {tool.providers.map((p, i) => (
                  <div key={i} className="flex min-h-12 items-center gap-3 py-1.5 ps-4 pe-3.5">
                    <span dir="auto" className="min-w-0 flex-1 text-copy break-words text-fg">{p.name}</span>
                    <span className="max-w-[60%] shrink-0 text-end text-ui text-muted tabular-nums">{toolPriceText(p.price)}</span>
                  </div>
                ))}
              </SettingsCard>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
