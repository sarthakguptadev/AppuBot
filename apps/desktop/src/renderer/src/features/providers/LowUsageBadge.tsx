/**
 * An account running low, beside its other badges in Settings › Agents: its lowest window's "18% left · 5 h", in the
 * warning fill below `RING_LOW_LEFT` (30%) and the danger one below `RING_OUT_LEFT` (10%), as the rail's rings.
 * Clicking it opens that account's windows as the rail's card shows them.
 */
import { useRef, useState } from 'react';
import type { Provider } from '@appubot/protocol';
import { Badge, Popover } from '../../components/ui';
import { AccountBlock, groupOf, windowLabel } from '../../components/layout/UsageRings';
import { RING_LOW_LEFT, RING_OUT_LEFT, leftOf } from '../../components/layout/usageRingModel';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useNow } from './useLimits';

export function LowUsageBadge({ provider }: { provider: Provider }) {
  const t = useT();
  const now = useNow(30_000);
  const limits = useStore((s) => s.limits?.find((l) => l.providerId === provider.id));
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  if (!limits?.windows.length) return null;
  const lowest = limits.windows.map((w) => ({ w, left: leftOf(w, limits, now) })).sort((a, b) => a.left - b.left)[0]!;
  if (lowest.left >= RING_LOW_LEFT) return null;
  const label = `${t('prefs.usage.rail.left', { percent: lowest.left })} · ${groupOf(lowest.w) || windowLabel(t, lowest.w)}`;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)}
        className="shrink-0 cursor-pointer rounded-[6px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ab-ring)]"
      >
        <Badge tone={lowest.left < RING_OUT_LEFT ? 'danger' : 'warning'} className="font-medium">{label}</Badge>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side="bottom" align="end" label={label} className="w-[340px] p-2">
        <AccountBlock provider={provider} limits={limits} />
      </Popover>
    </>
  );
}
