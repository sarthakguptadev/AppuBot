import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { agentDisplayName, agentLimits, agentWindows, cacheHitRate, threadTitle, updatedAgoText, clockHours, extraUsageText, formatTokens, formatUsd, intlLocale, limitsStatusText, ACTIVITY_KEY, activityDays, dayKey, mergeDays, readLedger, usageRanges } from '@appubot/chat-core';
import type { Bot, LimitSample, LimitWindow, ProviderLimits, Thread, UsageBucket, UsageRange, UsageSummary, UsageTotals } from '@appubot/protocol';
import { agentChoices, providerBase } from '@appubot/protocol';
import { Download, RefreshCw } from '../../../components/ui/icons';
import { BotAvatar, Button, Tooltip, cn } from '../../../components/ui';
import { RollingText } from '../../../components/rare/AnimatedCounter';
import { GitHubActivity, type ActivityDay } from '../../../components/rare/GitHubActivity';
import { call } from '../../../lib/actions';
import { rpc } from '../../../lib/gateway';
import { remember, useRemembered } from '../../../lib/remembered';
import { useThisComputer } from '../../cloud/thisComputer';
import { ui, useStore } from '../../../lib/store';
import { AgentGlyph } from '../../providers/ModelPicker';
import { ProviderLogo } from '../../providers/providerLogos';
import { LimitMeter, LimitWindowRow, TONE_TEXT } from '../../providers/LimitMeter';
import { catalogModels } from '../../providers/useChoices';
import { refreshLimits, useAllLimits, useLimitHistory, useNow } from '../../providers/useLimits';
import { USAGE_ACTIVITY_TITLE, USAGE_BY_AGENT_TITLE, USAGE_BY_BOT_TITLE, USAGE_BY_CHAT_TITLE, USAGE_BY_MODEL_TITLE, USAGE_BREAKDOWN_TITLE, USAGE_LIMITS_TITLE, USAGE_TITLE, USAGE_TRENDS_TITLE, settingAnchorId } from '../nav';
import { SETTINGS_ROW, SettingsCard, SettingsEmptyState, SettingsGroup, SettingsSegmented, SectionLoading } from './shared';
import { tn, useT } from '../../../lib/i18n';
import { usageCardId, useUsageFocus } from '../../usage/usageFocus';
import { usageCsv, usageCsvName } from '../../usage/usageCsv';
import { addUpUsage } from '../../usage/usageAll';
import { rememberedOn } from '../../cloud/cloudClient';
import { ComputerIcon, useComputers } from '../../cloud/ComputerMenu';
import { shownFilter, useComputerFilter } from '../../cloud/computerFilter';
import { useRosters } from '../../cloud/rosters';
import type { ComputerEntry } from '../../cloud/computers';
import { browserSave } from '../../cloud/remoteFiles';

/*
 * Settings › Usage: how much the bots used their agents (only requests run in a bot's
 * folder: `scope: 'bots'`), from the agents' own
 * history (`usage.summary`), with what it would have cost at API prices. Three numbers, a bar per hour or day, then
 * the same by model and by agent.
 */

const NUM = 'tabular-nums text-end';

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <SettingsCard divided={false} className="flex min-w-0 flex-col gap-1 px-4 py-3.5">
      <div className="text-note text-muted">{label}</div>
      <div className="text-[24px] leading-tight font-semibold tracking-[-0.02em] tabular-nums text-fg"><RollingText text={value} /></div>
      {sub ? <div className="text-note leading-snug text-muted">{sub}</div> : null}
    </SettingsCard>
  );
}

const bucketLabel = (b: UsageBucket, bucket: UsageSummary['bucket']): string =>
  bucket === 'hour'
    ? new Date(b.start).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() })
    : new Date(b.start).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short' });

const axisLabel = (b: UsageBucket, bucket: UsageSummary['bucket']): string =>
  bucket === 'hour'
    ? new Date(b.start).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() })
    : new Date(b.start).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' });

/** one bar per hour or day: cost, or tokens when nothing had a price */
/** the stacks' shades of the accent, the most used agent first */
const STACK_SHADES = [1, 0.62, 0.38, 0.2];

/**
 * The chart's stacks: each agent's part of every bar (`agentSeries`), most used first, the ones past the fourth together.
 * Null when one agent or none used the range (a plain bar says it all), or the computer predates it.
 */
function chartStacks(data: UsageSummary, byCost: boolean, other: string): { names: string[]; parts: number[][] } | null {
  const rows = (data.agentSeries ?? [])
    .map((a) => {
      const values = byCost ? a.costUsd : a.tokens;
      return { name: data.agents.find((x) => x.id === a.id)?.name ?? a.id, values, total: values.reduce((x, y) => x + y, 0) };
    })
    .filter((r) => r.total > 0)
    .sort((x, y) => y.total - x.total);
  if (rows.length < 2) return null;
  const shown = rows.length > STACK_SHADES.length ? rows.slice(0, STACK_SHADES.length - 1) : rows;
  const rest = rows.slice(shown.length);
  const names = shown.map((r) => r.name);
  const parts = data.series.map((_, i) => shown.map((r) => r.values[i] ?? 0));
  if (rest.length) {
    names.push(other);
    parts.forEach((p, i) => p.push(rest.reduce((x, r) => x + (r.values[i] ?? 0), 0)));
  }
  return { names, parts };
}

function UsageChart({ data }: { data: UsageSummary }) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);
  const byCost = data.totals.costUsd > 0;
  const value = (b: UsageBucket): number => (byCost ? b.costUsd : b.tokens);
  const show = (n: number): string => (byCost ? formatUsd(n) : t('prefs.usage.tokens', { tokens: formatTokens(n) }));
  const per = t(`prefs.usage.${byCost ? 'cost' : 'tokens'}Per.${data.bucket}`);
  const max = Math.max(0, ...data.series.map(value));
  const now = Date.now();
  const h = hover === null ? undefined : data.series[hover];
  const last = data.series.length - 1;
  const ticks = [0, Math.floor(last / 2), last];
  const stacks = useMemo(() => chartStacks(data, byCost, t('prefs.usage.otherAgents')), [data, byCost, t]);
  return (
    <div className={cn(SETTINGS_ROW, 'flex flex-col gap-2 py-4')}>
      <div className="flex min-h-5 items-baseline justify-between gap-4 text-note">
        <span className="text-muted">{per}</span>
        {h ? (
          <span className="text-fg tabular-nums">
            <span className="text-muted">{bucketLabel(h, data.bucket)} · </span>
            {byCost ? t('prefs.usage.costAndTokens', { cost: formatUsd(h.costUsd), tokens: formatTokens(h.tokens) }) : t('prefs.usage.tokens', { tokens: formatTokens(h.tokens) })}
          </span>
        ) : max > 0 ? <span className="text-muted tabular-nums">{t('prefs.usage.peak', { value: show(max) })}</span> : null}
      </div>
      <div
        className="relative flex h-36 items-end gap-[2px] border-b border-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]"
        role="img"
        aria-label={per}
        onMouseLeave={() => setHover(null)}
      >
        {/* a faint line at the peak */}
        {max > 0 ? <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)]" /> : null}
        {data.series.map((b, i) => {
          const v = value(b);
          const pct = max > 0 ? (v / max) * 100 : 0;
          return (
            <div key={b.start} className="flex h-full min-w-0 flex-1 items-end justify-center" onMouseEnter={() => setHover(i)}>
              <div
                className={cn(
                  'mx-auto flex w-full max-w-10 flex-col-reverse gap-px overflow-hidden rounded-t-[4px] transition-opacity duration-100',
                  !stacks && 'bg-accent',
                  hover !== null && hover !== i && 'opacity-45',
                  b.start > now && 'opacity-0',
                )}
                style={{ height: v > 0 ? `max(2px, ${pct}%)` : 0 }}
              >
                {stacks && v > 0 ? stacks.parts[i]!.map((part, k) => (
                  part > 0 ? <div key={k} className="w-full shrink-0 bg-accent" style={{ flexGrow: part, flexBasis: 0, opacity: STACK_SHADES[k] }} /> : null
                )) : null}
              </div>
            </div>
          );
        })}
      </div>
      <div className="relative h-4 text-[11px] text-muted tabular-nums">
        {ticks.map((i, k) => {
          const b = data.series[i];
          if (!b) return null;
          const left = data.series.length > 1 ? (i / last) * 100 : 0;
          return (
            <span
              key={k}
              className="absolute top-0 whitespace-nowrap"
              style={k === 0 ? { left: 0 } : k === ticks.length - 1 ? { right: 0 } : { left: `${left}%`, transform: 'translateX(-50%)' }}
            >
              {axisLabel(b, data.bucket)}
            </span>
          );
        })}
      </div>
      {stacks ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-note text-muted">
          {stacks.names.map((name, k) => (
            <span key={name} className="inline-flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent" style={{ opacity: STACK_SHADES[k] }} />
              <span className="truncate">{name}</span>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type UsageRow = { key: string; name: string; tokens: number; costUsd: number; priced?: boolean; leading?: ReactNode; sub?: string; onClick?: () => void };

/** a table: name, then numbers (tokens, cache hit when the rows have it, cost); a row with `onClick` opens what it names */
function UsageTable({ rows, nameLabel }: {
  nameLabel: string;
  rows: (UsageRow & Partial<UsageTotals>)[];
}) {
  const t = useT();
  const cache = rows.some((r) => r.cacheRead !== undefined);
  const cols = cache ? 'grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_5.5rem]' : 'grid-cols-[minmax(0,1fr)_4.5rem_5.5rem]';
  return (
    <SettingsCard>
      <div className={cn(SETTINGS_ROW, 'settings-row-dense grid gap-3 py-2 text-note text-muted', cols)}>
        <span>{nameLabel}</span>
        <span className={NUM}>{t('prefs.usage.col.tokens')}</span>
        {cache ? <span className={NUM}>{t('prefs.usage.col.cache')}</span> : null}
        <span className={NUM}>{t('prefs.usage.col.cost')}</span>
      </div>
      {rows.map((r) => (
        <div
          key={r.key}
          {...(r.onClick ? { role: 'button', tabIndex: 0, onClick: r.onClick, onKeyDown: (e: { key: string; preventDefault(): void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); r.onClick!(); } } } : {})}
          className={cn(SETTINGS_ROW, 'settings-row-dense grid items-center gap-3 py-2.5 text-copy', cols, r.onClick && 'cursor-default outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_8%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_4.5%,transparent)]')}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {r.leading}
            <span className="min-w-0">
              <span className="block truncate font-medium text-fg">{r.name}</span>
              {r.sub ? <span className="block truncate text-note text-muted">{r.sub}</span> : null}
            </span>
          </span>
          <span className={cn(NUM, 'text-fg')}>{formatTokens(r.tokens)}</span>
          {cache ? <span className={cn(NUM, 'text-muted')}>{r.cacheRead !== undefined ? cacheHitRate(r as UsageTotals) || '-' : '-'}</span> : null}
          {r.priced === false ? (
            <Tooltip label={t('prefs.usage.noPrice.title')}>
              <span className={cn(NUM, 'text-muted')}>{t('prefs.usage.noPrice')}</span>
            </Tooltip>
          ) : (
            <span className={cn(NUM, 'text-fg')}>{formatUsd(r.costUsd)}</span>
          )}
        </div>
      ))}
    </SettingsCard>
  );
}

/* ---------- plan limits ---------- */

/** a ring's click counts this long: long enough for the page to open, never again on a later visit */
const FOCUS_FRESH_MS = 3_000;

/** The card a ring in the rail asked for (usageFocus.ts): scrolled to and marked for a moment. */
function useFocusedCard(providerId: string): boolean {
  const focus = useUsageFocus();
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (focus.providerId !== providerId || Date.now() - focus.at > FOCUS_FRESH_MS) return;
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const frame = requestAnimationFrame(() => document.getElementById(usageCardId(providerId))?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' }));
    setLit(true);
    const off = setTimeout(() => setLit(false), 1400);
    return () => { cancelAnimationFrame(frame); clearTimeout(off); };
  }, [focus, providerId]);
  return lit;
}

/** One agent's card: its glyph, name, plan pill and account, then a row per window and the extra usage. */
function LimitsCard({ l, now, wide, history }: { l: ProviderLimits; now: number; wide: boolean; history?: readonly LimitSample[] }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const threads = useStore((s) => s.threads);
  const bots = useStore((s) => s.bots);
  const p = providers.find((x) => x.id === l.providerId);
  const agent = p ?? { id: l.providerId, name: l.providerId };
  const catalog = useStore((s) => s.catalogs[l.providerId]);
  const models = useMemo(() => {
    const known = agentChoices(threads, l.providerId).models;
    return known.length ? known : catalogModels(l.providerId, catalog);
  }, [threads, l.providerId, catalog]);
  const using = bots.filter((b) => b.providerId === l.providerId).length;
  const whole = agentLimits(l, now);
  const sub = [p?.auth?.account, using ? tn('prefs.usage.bots', using) : ''].filter(Boolean).join(' · ');
  const lit = useFocusedCard(l.providerId);
  return (
    <div id={usageCardId(l.providerId)} className="relative min-w-0 scroll-mt-4">
    <SettingsCard className="min-w-0">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <AgentGlyph agent={agent} size={16} />
        <span className="truncate text-copy font-medium text-fg">{agentDisplayName(agent, providers)}</span>
        {l.plan ? <span className="ab-pill shrink-0 rounded-md bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] px-1.5 py-px text-[11px] text-fg-2">{l.plan}</span> : null}
        {whole && whole.tone !== 'ok' ? <span className={cn('shrink-0 text-[11px]', TONE_TEXT[whole.tone])}>{whole.tone === 'low' ? t('prefs.usage.low') : whole.tone === 'extra' ? t('prefs.usage.onExtra') : t('prefs.usage.usedUp')}</span> : null}
        <span className="ms-auto min-w-0 truncate text-note text-muted">{sub}</span>
      </div>
      {l.status === 'error' || l.status === 'live' ? <div className={cn('px-4 pb-2 text-note', l.status === 'error' ? 'text-danger' : 'text-muted')}>{limitsStatusText(l, now)}</div> : null}
      {l.spendLimitReached ? <div className="px-4 py-2 text-note text-danger">{t('prefs.usage.spendLimit')}</div> : null}
      {l.windows.map((w) => <LimitWindowRow key={w.id} w={w} limits={l} models={models} now={now} compact={!wide} samples={history?.filter((x) => x.providerId === l.providerId && x.windowId === w.id)} />)}
      {l.extra?.enabled || l.extra?.usedUsd !== undefined ? (
        wide ? (
          <div className="grid grid-cols-[minmax(7rem,1.1fr)_minmax(0,2fr)_6.5rem_minmax(8rem,1fr)] items-center gap-4 px-4 py-3">
            <div className="min-w-0">
              <div className="text-copy font-medium text-fg">{t('prefs.usage.extra')}</div>
              <div className="text-note text-muted">{l.extra.enabled ? t('prefs.usage.extra.on') : t('prefs.usage.off')}</div>
            </div>
            <LimitMeter left={l.extra.limitUsd && l.extra.usedUsd !== undefined ? 100 - (l.extra.usedUsd / l.extra.limitUsd) * 100 : 100} tone={l.extra.inUse ? 'extra' : 'ok'} className="h-1.5 w-full" />
            <span className="text-end text-copy tabular-nums text-fg">{l.extra.limitUsd && l.extra.usedUsd !== undefined ? t('prefs.usage.left', { amount: `$${(l.extra.limitUsd - l.extra.usedUsd).toFixed(2).replace(/\.00$/, '')}` }) : l.extra.enabled ? t('prefs.usage.on') : t('prefs.usage.off')}</span>
            <span className="truncate text-end text-note text-muted tabular-nums">{extraUsageText(l.extra)}</span>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 text-note">
            <span className="text-fg">{t('prefs.usage.extra')}</span>
            <span className="text-muted tabular-nums">{extraUsageText(l.extra)}</span>
          </div>
        )
      ) : null}
    </SettingsCard>
      <span aria-hidden className={cn('squircle pointer-events-none absolute inset-0 rounded-card bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] transition-opacity duration-700 ease-out motion-reduce:transition-none', lit ? 'opacity-100' : 'opacity-0')} />
    </div>
  );
}

/** Settings › Usage › Plan limits: a card per agent with limits, one quiet line for the rest. */
function PlanLimitsGroup({ history }: { history?: readonly LimitSample[] }) {
  const t = useT();
  const supported = useStore((s) => s.limitsSupported);
  const providers = useStore((s) => s.providers);
  const limits = useAllLimits(supported);
  const now = useNow(30_000);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => { setRefreshing(true); try { await refreshLimits('force'); } finally { setRefreshing(false); } };
  if (!supported) return null;
  const withLimits = limits.filter((l) => l.windows.length && l.status !== 'unavailable' && l.status !== 'signed_out');
  const without = limits.filter((l) => !withLimits.includes(l));
  const name = (id: string) => { const p = providers.find((x) => x.id === id); return p ? agentDisplayName(p, providers) : id; };
  // the biggest card (most windows) on top at full width, the rest two to a row
  const sorted = [...withLimits].sort((a, b) => b.windows.length - a.windows.length);
  const wide = sorted.length === 1 || (sorted[0]?.windows.length ?? 0) > 2 ? sorted.slice(0, 1) : [];
  const rest = sorted.filter((l) => !wide.includes(l));
  // when the numbers were last read (a card whose read failed says so itself)
  const updatedAt = withLimits.reduce<number | undefined>((m, l) => (m === undefined || l.updatedAt > m ? l.updatedAt : m), undefined);
  const quiet = without.map((l) => `${name(l.providerId)}: ${l.message ?? limitsStatusText(l, now).toLowerCase()}`).join(' · ');
  return (
    <SettingsGroup
      title={USAGE_LIMITS_TITLE}
      action={(
        <div className="flex items-center gap-2">
          {updatedAt ? <span className="text-note text-muted tabular-nums">{updatedAgoText(updatedAt, now)}</span> : null}
          <Button size="sm" variant="ghost" icon={RefreshCw} loading={refreshing} onClick={() => void refresh()}>{t('prefs.common.refresh')}</Button>
        </div>
      )}
      bare
    >
      {!withLimits.length ? (
        <SettingsEmptyState>
          {limits.length ? t('prefs.usage.noLimits', { others: quiet }) : t('prefs.usage.nothingRead')}
        </SettingsEmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          {wide.map((l) => <LimitsCard key={l.providerId} l={l} now={now} history={history} wide />)}
          {/* one card left over takes the full width like the one above it, never half a row */}
          {rest.length === 1 ? <LimitsCard key={rest[0]!.providerId} l={rest[0]!} now={now} history={history} wide /> : null}
          {rest.length > 1 ? <div className="grid grid-cols-1 gap-3 md:grid-cols-2">{rest.map((l) => <LimitsCard key={l.providerId} l={l} now={now} history={history} wide={false} />)}</div> : null}
          {quiet ? <p className="px-4 text-note leading-normal text-muted">{quiet}</p> : null}
        </div>
      )}
    </SettingsGroup>
  );
}

/**
 * A window's use over the range as a line (`providers.limitsHistory`): it holds each reading until the next, so a
 * reset drops straight down. From the last reading before the range, to the window's use now.
 */
function trendPoints(w: LimitWindow, samples: readonly LimitSample[], from: number, now: number): [number, number][] {
  const before = samples.filter((x) => x.ts < from).at(-1);
  const inside = samples.filter((x) => x.ts >= from && x.ts <= now);
  const pts: [number, number][] = [];
  let last: number | undefined = before?.usedPercent;
  if (last !== undefined) pts.push([from, last]);
  for (const x of inside) {
    if (last !== undefined) pts.push([x.ts, last]);
    pts.push([x.ts, x.usedPercent]);
    last = x.usedPercent;
  }
  if (last === undefined) return [];
  const current = w.resetsAt !== undefined && w.resetsAt <= now ? 0 : w.usedPercent;
  pts.push([now, last], [now, current]);
  return pts;
}

function TrendLine({ points, from, now }: { points: [number, number][]; from: number; now: number }) {
  const x = (ts: number) => (((ts - from) / Math.max(1, now - from)) * 100).toFixed(2);
  const y = (u: number) => (24 - (Math.max(0, Math.min(100, u)) / 100) * 22).toFixed(2);
  const line = points.map(([ts, u]) => `${x(ts)},${y(u)}`).join(' ');
  const first = points[0]!;
  const area = `M${x(first[0])},24 L${line.replaceAll(' ', ' L')} L${x(now)},24 Z`;
  return (
    <svg aria-hidden viewBox="0 0 100 24" preserveAspectRatio="none" className="h-7 w-full overflow-visible text-[color-mix(in_srgb,var(--ab-fg)_42%,transparent)]">
      <line x1="0" y1="24" x2="100" y2="24" vectorEffect="non-scaling-stroke" className="stroke-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]" strokeWidth={1} />
      <path d={area} className="fill-current opacity-15" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Each signed-in agent's general windows over the page's range, from the computer's limit history. */
function TrendsGroup({ history, from }: { history?: readonly LimitSample[]; from: number }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const limits = useStore((s) => s.limits);
  const now = useNow(60_000);
  const rows = useMemo(() => {
    if (!history?.length) return [];
    return limits
      .filter((l) => l.windows.length && l.status !== 'unavailable' && l.status !== 'signed_out')
      .flatMap((l) => agentWindows(l).map((w) => {
        const samples = history.filter((x) => x.providerId === l.providerId && x.windowId === w.id);
        return { l, w, points: trendPoints(w, samples, from, now) };
      }))
      .filter((r) => r.points.length > 2);
  }, [history, limits, from, now]);
  if (!rows.length) return null;
  return (
    <SettingsGroup title={USAGE_TRENDS_TITLE} bare>
      <SettingsCard>
        {rows.map(({ l, w, points }) => {
          const p = providers.find((x) => x.id === l.providerId);
          const agent = p ?? { id: l.providerId, name: l.providerId };
          return (
            <div key={`${l.providerId}:${w.id}`} className={cn(SETTINGS_ROW, 'settings-row-dense grid grid-cols-[minmax(8rem,1fr)_minmax(0,2.4fr)_5.5rem] items-center gap-4 py-2.5')}>
              <span className="flex min-w-0 items-center gap-2.5">
                <AgentGlyph agent={agent} size={16} />
                <span className="min-w-0">
                  <span className="block truncate text-copy font-medium text-fg">{agentDisplayName(agent, providers)}</span>
                  <span className="block truncate text-note text-muted">{w.label}</span>
                </span>
              </span>
              <TrendLine points={points} from={from} now={now} />
              <span className={cn(NUM, 'text-copy text-fg')}>{t('shared.limit.used', { percent: Math.round(points.at(-1)![1]) })}</span>
            </div>
          );
        })}
      </SettingsCard>
    </SettingsGroup>
  );
}

const dayText = (date: string): string =>
  new Date(`${date}T12:00:00`).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * A year of days as a grid (Rare UI's GitHubActivity): each month the computer reads is added to a tally of days kept
 * for this computer (usageActivity.ts), so the grid fills from the first look on; the panel under it stacks the
 * agents used most in the last 30 days. `shown`: the page's own answer when its range is the month (not asked twice).
 */
function ActivityGroup({ shown }: { shown: UsageSummary | null }) {
  const t = useT();
  const has = shown?.range === '30d';
  const { data } = useRemembered<UsageSummary>('usage:30d', async () => {
    if (has) return undefined;
    try { return await rpc('usage.summary', { range: '30d', scope: 'bots' }, { timeoutMs: 120_000 }); } catch { return undefined; }
  });
  const month = has ? shown : data;
  const kept = useStore((s) => s.remembered[ACTIVITY_KEY]?.value);
  const ledger = useMemo(() => readLedger(kept), [kept]);
  useEffect(() => {
    if (!month || month.bucket !== 'day') return;
    const next = mergeDays(ledger, month.series, Date.now());
    if (next !== ledger) remember(ACTIVITY_KEY, next);
  }, [month, ledger]);

  const today = dayKey(useNow(60_000));
  const activity = useMemo(() => activityDays(ledger, new Date(`${today}T12:00:00`).getTime()), [ledger, today]);
  const tops = useMemo(() => (month?.agents ?? []).filter((a) => a.tokens > 0).slice(0, 3).map((a) => ({
    name: a.name,
    count: formatTokens(a.tokens),
    logo: <ProviderLogo id={providerBase(a.id)} size={15} className="text-fg" />,
  })), [month]);
  if (!activity.since) return null;

  const describe = (d: ActivityDay): string =>
    d.unknown ? t('prefs.usage.day.unknown', { date: dayText(d.date) }) : d.count ? t('prefs.usage.day.tokens', { tokens: formatTokens(d.count), date: dayText(d.date) }) : t('prefs.usage.day.none', { date: dayText(d.date) });
  return (
    <SettingsGroup title={USAGE_ACTIVITY_TITLE} bare>
      <SettingsCard divided={false}>
        <GitHubActivity
          fill
          showMonths
          days={activity.days}
          tops={tops}
          heading={activity.active ? tn('prefs.usage.activeDays', activity.active, { tokens: formatTokens(activity.tokens) }) : t('prefs.usage.nothingYet')}
          describe={describe}
          label={t('prefs.usage.mostUsed')}
          showLabel={t('prefs.usage.mostUsed.show')}
          hideLabel={t('prefs.usage.mostUsed.hide')}
          accent="var(--ab-accent)"
          cellSize={11}
          locale={intlLocale()}
          className="rounded-none bg-transparent"
        />
      </SettingsCard>
    </SettingsGroup>
  );
}

type BreakdownTab = 'bot' | 'chat' | 'model' | 'agent';

/** the titles a search result or a link can open the breakdown on (Settings search's "By model", nav.ts) */
const BREAKDOWN_TITLES = (): Record<BreakdownTab, string> => ({ bot: USAGE_BY_BOT_TITLE, chat: USAGE_BY_CHAT_TITLE, model: USAGE_BY_MODEL_TITLE, agent: USAGE_BY_AGENT_TITLE });

/**
 * One table of what used the range, by bot (each bot's folder's part, named and pictured), chat (the chats that used
 * the most; a click opens one on this computer), model or agent, picked with a toggle. A link to one of those titles
 * (`settingsTarget`) opens it on that one.
 */
function BreakdownGroup({ data, elsewhere }: { data: UsageSummary; elsewhere?: { bots: readonly Bot[]; threads: readonly Thread[] } }) {
  const t = useT();
  const here = useStore((s) => s.bots);
  const hereThreads = useStore((s) => s.threads);
  const target = useStore((s) => s.settingsTarget);
  const bots = useMemo(() => (elsewhere ? [...here, ...elsewhere.bots] : here), [here, elsewhere]);
  const threads = useMemo(() => (elsewhere ? [...hereThreads, ...elsewhere.threads] : hereThreads), [hereThreads, elsewhere]);
  const onScreen = useMemo(() => new Set(hereThreads.map((x) => x.id)), [hereThreads]);
  const byDir = useMemo(() => new Map(bots.map((b) => [folderName(b.workspace), b])), [bots]);
  const botRows: UsageRow[] = (data.bots ?? []).filter((r) => r.tokens > 0).map((r) => {
    const bot = byDir.get(r.dir);
    return { key: r.dir, name: bot?.name ?? r.dir, tokens: r.tokens, costUsd: r.costUsd, leading: bot ? <BotAvatar bot={bot} size={20} still /> : <span aria-hidden className="size-5 shrink-0" /> };
  });
  const botOf = new Map(bots.map((b) => [b.id, b]));
  const chatRows: UsageRow[] = (data.chats ?? []).flatMap((c) => {
    const th = threads.find((x) => x.id === c.threadId);
    if (!th) return [];
    const bot = botOf.get(th.botId);
    return [{ key: c.threadId, name: threadTitle(th), sub: bot?.name, tokens: c.tokens, costUsd: c.costUsd, leading: bot ? <BotAvatar bot={bot} size={20} still /> : <span aria-hidden className="size-5 shrink-0" />, ...(onScreen.has(c.threadId) ? { onClick: () => ui.openThread(c.threadId) } : {}) }];
  });
  const tables: Record<BreakdownTab, { label: string; rows: (UsageRow & Partial<UsageTotals>)[] }> = {
    bot: { label: t('prefs.usage.col.bot'), rows: botRows },
    chat: { label: t('prefs.usage.col.chat'), rows: chatRows },
    model: { label: t('prefs.usage.col.model'), rows: data.models.map((m) => ({ ...m, key: m.model })) },
    agent: { label: t('prefs.usage.col.agent'), rows: data.agents.map((a) => ({ ...a, key: a.id })) },
  };
  const tabs = (Object.keys(tables) as BreakdownTab[]).filter((k) => tables[k].rows.length);
  const [picked, setPicked] = useState<BreakdownTab>('bot');
  useEffect(() => {
    if (!target) return;
    const titles = BREAKDOWN_TITLES();
    const hit = (Object.keys(titles) as BreakdownTab[]).find((k) => settingAnchorId(titles[k]) === target);
    if (hit) setPicked(hit);
  }, [target]);
  const tab = tabs.includes(picked) ? picked : tabs[0];
  if (!tab) return null;
  return (
    <SettingsGroup
      title={USAGE_BREAKDOWN_TITLE}
      action={tabs.length > 1 ? <SettingsSegmented label={USAGE_BREAKDOWN_TITLE} value={tab} onChange={setPicked} options={tabs.map((k) => ({ value: k, label: tables[k].label }))} /> : undefined}
      bare
    >
      <div className="relative">
        {/* where a link to one of the four lands: the group's top */}
        {Object.values(BREAKDOWN_TITLES()).map((title) => <span key={title} id={settingAnchorId(title)} aria-hidden className="absolute -top-10 scroll-mt-24" />)}
        <UsageTable nameLabel={tables[tab].label} rows={tables[tab].rows} />
      </div>
    </SettingsGroup>
  );
}

/** a folder's last part, whichever the slashes */
const folderName = (p: string | undefined): string => (p ?? '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';

/**
 * With the sidebar's filter on All and more than one computer: the other computers' last answers for `key` (their
 * saved copies; this Mac's own while another is on screen), each with when it was read. Nothing is woken or asked.
 */
function useElsewhere(key: string, range: UsageRange): { computers: ComputerEntry[]; answers: { c: ComputerEntry; at: number; value: UsageSummary }[] } {
  const filter = useComputerFilter((s) => s.key);
  const { computers } = useComputers();
  const all = computers.length > 1 && shownFilter(filter, computers) === null;
  const others = all ? computers.filter((c) => !c.current && !c.pending) : [];
  const sig = others.map((c) => `${c.key}:${c.team ?? ''}`).join(',');
  const [answers, setAnswers] = useState<{ c: ComputerEntry; at: number; value: UsageSummary }[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all(others.map(async (c) => {
      const r = (await rememberedOn(c).catch(() => ({})) as Record<string, { at: number; value: unknown }>)[key];
      const v = r?.value as UsageSummary | undefined;
      return v && v.range === range && Array.isArray(v.series) && v.totals ? { c, at: r!.at, value: v } : null;
    })).then((xs) => { if (live) setAnswers(xs.filter((x): x is NonNullable<typeof x> => !!x)); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig, key, range]);
  return { computers: others, answers: all ? answers : [] };
}

export function UsageSection() {
  const t = useT();
  const computer = useThisComputer();
  const [range, setRange] = useState<UsageRange>('7d');
  const supported = useStore((s) => s.limitsSupported);
  // the last numbers read show at once (lib/remembered.ts, per computer); a fresh read replaces them when it lands
  // (a first look reads weeks of logs: longer than a normal call)
  const { data: own, loading, failed, reload } = useRemembered<UsageSummary>(`usage:${range}`, () =>
    call('usage.summary', { range, scope: 'bots' }, { errorTitle: t('prefs.usage.readFailed'), timeoutMs: 120_000 }));
  // the sidebar on All: every computer's last answer added up (this one's live)
  const elsewhere = useElsewhere(`usage:${range}`, range);
  const data = useMemo(() => (own && elsewhere.answers.length ? addUpUsage([own, ...elsewhere.answers.map((a) => a.value)]) : own), [own, elsewhere.answers]);
  const rosters = useRosters((s) => s.lists);
  const elsewhereLists = useMemo(() => (elsewhere.answers.length ? {
    bots: elsewhere.answers.flatMap((a) => rosters[a.c.key]?.bots ?? []),
    threads: elsewhere.answers.flatMap((a) => rosters[a.c.key]?.threads ?? []),
  } : undefined), [elsewhere.answers, rosters]);
  const now = useNow(60_000);

  const phrase = usageRanges().find((r) => r.id === range)?.phrase ?? '';
  const totals = data?.totals;
  const empty = !!data && data.sources.length === 0;
  const unused = !!data && !empty && totals!.requests === 0;
  const history = useLimitHistory(supported);
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const exportCsv = () => {
    if (!data) return;
    const csv = usageCsv(data, {
      bot: (dir) => bots.find((b) => folderName(b.workspace) === dir)?.name,
      chat: (id) => { const th = threads.find((x) => x.id === id); return th ? threadTitle(th) : undefined; },
    });
    browserSave(new TextEncoder().encode(csv), usageCsvName(data), 'text/csv');
  };
  const day = new Date();
  const from = new Date(day.getFullYear(), day.getMonth(), day.getDate() - (range === 'today' ? 0 : range === '7d' ? 6 : 29)).getTime();
  const asOf = data ? new Date(`${data.pricesAsOf}T12:00:00`).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'long', year: 'numeric' }) : '';

  return (
    <div>
      <PlanLimitsGroup history={history} />
      <SettingsGroup
        title={USAGE_TITLE}
        action={(
          <div className="flex items-center gap-1">
            <SettingsSegmented label={t('prefs.usage.range')} value={range} onChange={setRange} options={usageRanges().map((r) => ({ value: r.id, label: r.label }))} />
            {data && !empty ? (
              <Tooltip label={t('prefs.usage.exportCsv')}>
                <Button size="icon-sm" variant="ghost" icon={Download} aria-label={t('prefs.usage.exportCsv')} onClick={exportCsv} />
              </Tooltip>
            ) : null}
            <Tooltip label={t('prefs.usage.readAgain')}>
              <Button size="icon-sm" variant="ghost" icon={RefreshCw} aria-label={t('prefs.usage.readAgain')} loading={loading && !!data} onClick={() => void reload()} />
            </Tooltip>
          </div>
        )}
        bare
      >
        {!data ? (
          failed ? <SettingsEmptyState>{t('prefs.usage.couldntRead')}</SettingsEmptyState> : <SectionLoading />
        ) : empty ? (
          <SettingsEmptyState>
            {t('prefs.usage.noHistory', { computer: computer.name })}
          </SettingsEmptyState>
        ) : (
          <div className={cn('flex flex-col gap-3 transition-opacity', loading && 'opacity-60')}>
            {elsewhere.answers.length ? (
              <div className="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 px-[13px] text-note text-muted">
                {elsewhere.answers.map(({ c, at }) => (
                  <span key={c.key} className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="grid size-4 shrink-0 place-items-center text-fg-2"><ComputerIcon c={c} size={14} quiet /></span>
                    <span className="truncate text-fg-2">{c.name}</span>
                    <span className="shrink-0 tabular-nums">{updatedAgoText(at, now)}</span>
                  </span>
                ))}
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Tile
                label={t('prefs.usage.cost')}
                value={formatUsd(totals!.costUsd)}
                sub={t('prefs.usage.cost.sub')}
              />
              <Tile label={t('prefs.usage.col.tokens')} value={formatTokens(totals!.tokens)} sub={t('prefs.usage.tokens.sub', { written: formatTokens(totals!.output), cached: formatTokens(totals!.cacheRead) })} />
              <Tile label={t('prefs.usage.saved')} value={formatUsd(totals!.cacheSavingsUsd)} sub={cacheHitRate(totals!) ? t('prefs.usage.saved.sub', { rate: cacheHitRate(totals!) }) : undefined} />
            </div>
            {unused ? (
              <SettingsEmptyState>{t('prefs.usage.unused', { phrase })}</SettingsEmptyState>
            ) : (
              <SettingsCard><UsageChart data={data} /></SettingsCard>
            )}
          </div>
        )}
      </SettingsGroup>

      <TrendsGroup history={history} from={from} />

      {own && own.sources.length ? <ActivityGroup shown={own} /> : null}

      {data && !empty && !unused ? <BreakdownGroup data={data} elsewhere={elsewhereLists} /> : null}

      {data && !empty ? (
        <p className="mt-6 px-4 text-note leading-normal text-muted">
          {t('prefs.usage.footnote', { date: asOf })}
        </p>
      ) : null}
    </div>
  );
}
