import { agentDisplayName, extraUsageText, limitsStatusText, providerMark } from '@appubot/chat-core';
import { providerBase, type ProviderLimits } from '@appubot/protocol';
import { cn } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { LimitWindowRow } from '../providers/LimitMeter';
import { ProviderLogo } from '../providers/providerLogos';
import { useAllLimits, useNow } from '../providers/useLimits';

/** an account counts here once its own login has read at least one window; the rest show nothing */
export const withWindows = (limits: readonly ProviderLimits[]): ProviderLimits[] =>
  limits.filter((l) => l.windows.length > 0 && l.status !== 'unavailable' && l.status !== 'signed_out').sort((a, b) => b.windows.length - a.windows.length);

/**
 * The Usage page's plan limits: each signed-in agent account whose plan has limits (the store's `limits`, the same
 * reads as the rail's rings, asked again when the page opens), with a bar, what's left and the reset for each window.
 */
export function PlanLimits({ compact }: { compact: boolean }) {
  const t = useT();
  const supported = useStore((s) => s.limitsSupported);
  const providers = useStore((s) => s.providers);
  const limits = useAllLimits(supported);
  const now = useNow(30_000);
  const shown = withWindows(limits);
  if (!supported || !shown.length) return null;
  return (
    <section className="usage-card" aria-label={t('prefs.title.usage.limits')}>
      <h2 className="usage-title flex h-7 items-center ps-1">{t('prefs.title.usage.limits')}</h2>
      <div className="mt-3 grid grid-cols-1 gap-2">
        {shown.map((l) => {
          const p = providers.find((x) => x.id === l.providerId);
          const base = providerBase(l.providerId);
          return (
            <div key={l.providerId} className="usage-panel">
              <div className="flex min-w-0 items-center gap-2 px-4 py-3 text-copy">
                {providerMark(base) ? <ProviderLogo id={base} size={16} className="text-fg" /> : null}
                <span className="min-w-0 truncate font-medium text-[var(--page-fg)]">{p ? agentDisplayName(p, providers) : l.providerId}</span>
                {l.plan ? <span className="shrink-0 rounded-[6px] bg-[var(--page-chip)] px-1.5 text-[12px] leading-5 text-[var(--page-fg-2)]">{l.plan}</span> : null}
                {l.status === 'error' ? <span className={cn('ms-auto min-w-0 truncate text-[13px] text-danger')}>{limitsStatusText(l, now)}</span> : null}
              </div>
              {l.windows.map((w) => <LimitWindowRow key={w.id} w={w} limits={l} now={now} compact={compact} />)}
              {l.extra?.inUse || l.extra?.usedUsd !== undefined ? (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-[13px]">
                  <span className="text-[var(--page-fg)]">{t('shared.limit.extraUsage')}</span>
                  <span className="tabular-nums text-[var(--page-muted)]">{extraUsageText(l.extra)}</span>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
