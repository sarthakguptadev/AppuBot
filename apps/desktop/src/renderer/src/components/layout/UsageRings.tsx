import type { LimitWindow, Provider, ProviderLimits } from '@appubot/protocol';
import { LIMIT_LOW_LEFT } from '@appubot/protocol';
import { agentDisplayName, carriesOn, providerInitials, providerMark, shortReset, windowLeft, windowOut } from '@appubot/chat-core';
import { Icon, Tooltip, cn } from '../ui';
import { RefreshCw } from '../ui/icons';
import { useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { RegistryIcon } from '../../features/providers/providerLogos';
import { useNow } from '../../features/providers/useLimits';
import { USAGE_LIMITS_TITLE, settingAnchorId } from '../../features/settings/nav';

/** green while there's room, amber from 80% used (the picker's "low", 20% left), red from 95% used or once limited */
export type RingTone = 'ok' | 'near' | 'out';
export const RING_NEAR_USED = 100 - LIMIT_LOW_LEFT;
export const RING_OUT_USED = 95;

export interface UsageRing {
  /** 0..100: how much of the window is used */
  used: number;
  tone: RingTone;
  /** the window the ring shows */
  window: LimitWindow;
}

const passed = (w: LimitWindow, now: number): boolean => !!w.resetsAt && w.resetsAt <= now;

/**
 * An agent's ring: the tightest of its windows that count all its models (a single model's own cap shows in the
 * tooltip, not on the ring), or of all its windows when none does. Nothing when it isn't signed in or has no numbers.
 */
export function usageRing(l: ProviderLimits | undefined, now = Date.now()): UsageRing | undefined {
  if (!l || l.status === 'signed_out' || l.status === 'unavailable' || !l.windows.length) return undefined;
  const general = l.windows.filter((w) => w.scope.kind === 'all' || w.scope.kind === 'rest');
  const pool = general.length ? general : l.windows;
  const window = [...pool].sort((a, b) => (windowLeft(a, now) - windowLeft(b, now)) || ((a.resetsAt ?? Infinity) - (b.resetsAt ?? Infinity)))[0]!;
  const out = windowOut(window, now) || !!l.spendLimitReached;
  const used = out ? 100 : 100 - windowLeft(window, now);
  const warned = window.status === 'warning' && !passed(window, now);
  const tone: RingTone = out
    ? (carriesOn(l) && !l.spendLimitReached ? 'near' : 'out')
    : used >= RING_OUT_USED ? 'out' : used >= RING_NEAR_USED || warned ? 'near' : 'ok';
  return { used, tone, window };
}

/** The rings to show, in the agents' own order: signed-in agents that are on and have numbers. */
export function usageRings(limits: readonly ProviderLimits[], providers: readonly Provider[], now = Date.now()): { provider: Provider; limits: ProviderLimits; ring: UsageRing }[] {
  return providers.flatMap((p) => {
    if (p.enabled === false || p.auth?.state === 'logged_out') return [];
    const l = limits.find((x) => x.providerId === p.id);
    const ring = usageRing(l, now);
    return l && ring ? [{ provider: p, limits: l, ring }] : [];
  });
}

const TONE_STROKE: Record<RingTone, string> = { ok: 'text-success', near: 'text-attention', out: 'text-danger' };
const TONE_TEXT: Record<RingTone, string> = { ok: 'text-fg', near: 'text-attention', out: 'text-danger' };

const SIZE = 36;
const STROKE = 2.5;
const R = (SIZE - STROKE) / 2 - 1.5;
const C = 2 * Math.PI * R;

/** The agent's mark in the text colour (so it follows the theme), a registry agent's own icon, else its initials. */
function Mark({ p }: { p: Provider }) {
  const mark = providerMark(p.id);
  if (mark) {
    return (
      <svg viewBox={mark.viewBox} width={16} height={16} aria-hidden preserveAspectRatio="xMidYMid meet" className="shrink-0">
        {mark.paths.map((x, i) => <path key={i} d={x.d} fill="currentColor" fillOpacity={x.opacity} fillRule={x.evenOdd ? 'evenodd' : undefined} />)}
      </svg>
    );
  }
  if (p.iconSvg) return <RegistryIcon svg={p.iconSvg} size={16} />;
  return <span className="text-[10px] font-semibold">{providerInitials(p.name)}</span>;
}

/** A window's line in the tooltip: its name, how much is used, when it resets. */
function WindowLine({ w, l, now }: { w: LimitWindow; l: ProviderLimits; now: number }) {
  const t = useT();
  const r = usageRing({ ...l, windows: [w], spendLimitReached: false }, now)!;
  const out = windowOut(w, now);
  const reset = shortReset(w.resetsAt, now);
  return (
    <>
      <span className="min-w-0 truncate font-normal text-fg-2">{w.label}</span>
      <span className={cn('text-end font-normal whitespace-nowrap tabular-nums', TONE_TEXT[r.tone])}>{out ? (carriesOn(l) ? t('shared.limit.extraUsage') : t('shared.limit.usedUp')) : t('shared.limit.used', { percent: r.used })}</span>
      <span className="inline-flex items-center justify-end gap-1 font-normal whitespace-nowrap text-muted tabular-nums">{reset ? <><Icon icon={RefreshCw} size={10} />{reset}</> : null}</span>
    </>
  );
}

function RingButton({ provider, limits, ring, name, now }: { provider: Provider; limits: ProviderLimits; ring: UsageRing; name: string; now: number }) {
  const t = useT();
  const label = `${name}: ${ring.tone === 'out' && ring.used >= 100 ? t('shared.limit.usedUp') : t('shared.limit.used', { percent: ring.used })}`;
  const tip = (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <span className="truncate">{name}</span>
        {limits.plan ? <span className="shrink-0 font-normal text-muted">{limits.plan}</span> : null}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1">
        {limits.windows.map((w) => <WindowLine key={w.id} w={w} l={limits} now={now} />)}
      </div>
    </div>
  );
  return (
    <Tooltip label={tip} side="right" always>
      <button
        type="button"
        aria-label={label}
        onClick={() => ui.openSettings('usage', settingAnchorId(USAGE_LIMITS_TITLE))}
        className="ab-press no-drag relative grid size-[36px] shrink-0 place-items-center rounded-full text-fg-2 outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
        data-provider={provider.id}
      >
        <svg aria-hidden width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="pointer-events-none absolute inset-0 -rotate-90">
          <circle cx={SIZE / 2} cy={SIZE / 2} r={R} fill="none" strokeWidth={STROKE} className="stroke-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]" />
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={R}
            fill="none"
            stroke="currentColor"
            strokeWidth={STROKE}
            strokeLinecap="round"
            strokeDasharray={C}
            strokeDashoffset={C * (1 - Math.max(0, Math.min(100, ring.used)) / 100)}
            className={cn('transition-[stroke-dashoffset,color] duration-500 ease-out motion-reduce:transition-none', TONE_STROKE[ring.tone], ring.used <= 0 && 'opacity-0')}
          />
        </svg>
        <Mark p={provider} />
      </button>
    </Tooltip>
  );
}

/**
 * Above the rail's foot: a ring per signed-in agent with plan limits (Settings › Usage's numbers, as the computer last
 * read them), its mark inside, filled with how much of its tightest window is used. Hover lists every window; a click
 * opens Settings › Usage. Nothing at all when no agent has numbers.
 */
export function UsageRings() {
  const limits = useStore((s) => s.limits);
  const providers = useStore((s) => s.providers);
  const now = useNow(60_000);
  const rings = usageRings(limits, providers, now);
  if (!rings.length) return null;
  return (
    <div className="mb-1.5 flex flex-col items-center gap-1.5">
      {rings.map((r) => <RingButton key={r.provider.id} {...r} name={agentDisplayName(r.provider, providers)} now={now} />)}
    </div>
  );
}
