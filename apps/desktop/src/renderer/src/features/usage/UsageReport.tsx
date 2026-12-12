import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { intlLocale, threadTitle } from '@appubot/chat-core';
import { USAGE_WORKFLOWS_DIR, type Bot, type UsageSummary, type UsageTotals } from '@appubot/protocol';
import { ChevronDown, Waypoints } from '../../components/ui/icons';
import { BotAvatar, Icon, cn } from '../../components/ui';
import { tn, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { ProviderLogo } from '../providers/providerLogos';
import { BreakdownTabs } from './BreakdownTabs';
import { USAGE_BREAKDOWN_TITLE, USAGE_BY_AGENT_TITLE, USAGE_BY_BOT_TITLE, USAGE_BY_CHAT_TITLE, USAGE_BY_MODEL_TITLE, USAGE_TITLE, settingAnchorId } from '../settings/nav';
import {
  OTHER_COLOR, agentTotals, axisCost, byMetric, chartStacks, compact, folderName, formatCost, hitRate, labelEvery, metricOf, modelAgent, niceTicks, nothingPriced, percent1,
  seriesColors, shownTokens, unused, whole, type UsageMetric,
} from './usageView';

/*
 * The Usage page's report: the total and each agent's part beside the chart over the range, the totals, a breakdown
 * table (by model, bot, day or chat) and when the numbers were read.
 */

const SECTION_TITLE = 'usage-title';
const MUTED = 'usage-muted';

type Colors = Map<string, string>;

/** an agent's mark at 16px, or the space of one */
function Mark({ id, size = 16 }: { id: string | undefined; size?: number }) {
  return id ? <span className="grid shrink-0 place-items-center text-fg" style={{ width: size, height: size }}><ProviderLogo id={id} size={size} /></span> : <span aria-hidden className="shrink-0" style={{ width: size, height: size }} />;
}

/** a number shown short, read out whole */
function Amount({ shown, full }: { shown: string; full: string }) {
  return shown === full ? <>{shown}</> : <><span aria-hidden>{shown}</span><span className="sr-only">{full}</span></>;
}

export function UsageReport({ data, metric, updatedAt }: { data: UsageSummary; metric: UsageMetric; updatedAt: number }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const agents = useMemo(() => agentTotals(data, (key) => providers.find((p) => p.id === key)?.name), [data, providers]);
  const colors = useMemo(() => seriesColors([...agents].sort((a, b) => shownTokens(b) - shownTokens(a)).map((a) => a.key)), [agents]);
  const [tab, setTab] = useState<BreakdownTab>('bot');
  const breakdown = useRef<HTMLDivElement>(null);
  const viewDaily = () => { setTab('day'); requestAnimationFrame(() => breakdown.current?.focus({ preventScroll: false })); };
  if (unused(data)) {
    return (
      <div className="flex flex-col gap-4">
        <div className="usage-card text-copy text-[var(--page-fg-2)]">{t('prefs.usage.emptyRange')}</div>
        <Footer data={data} updatedAt={updatedAt} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 items-start gap-4 @min-[850px]:grid-cols-[minmax(260px,0.8fr)_1.5fr]">
        <Overview data={data} metric={metric} agents={agents} colors={colors} />
        <Trend data={data} metric={metric} colors={colors} onViewDaily={viewDaily} />
      </div>
      <Totals data={data} />
      <Breakdown ref={breakdown} data={data} metric={metric} tab={tab} onTab={setTab} />
      <Footer data={data} updatedAt={updatedAt} />
    </div>
  );
}

/* ---------- the total and each agent's part ---------- */

function Overview({ data, metric, agents, colors }: { data: UsageSummary; metric: UsageMetric; agents: ReturnType<typeof agentTotals>; colors: Colors }) {
  const t = useT();
  const locale = intlLocale();
  const total = metricOf(metric, data.totals);
  const known = metric === 'cost' ? data.totals.costUsd : shownTokens(data.totals);
  const rate = hitRate(data.totals);
  const sessions = data.sessions ?? data.totals.requests;
  const unpriced = data.models.filter((m) => !m.priced).map((m) => m.name);
  const rows = byMetric(agents, metric);
  return (
    <section className="usage-card relative flex flex-col gap-5">
      <span id={settingAnchorId(USAGE_TITLE)} aria-hidden className="absolute scroll-mt-6" />
      <div className="min-w-0">
        <div className="px-1 pt-1 text-[32px] leading-[1.15] font-semibold tracking-[-0.5px] tabular-nums text-[var(--page-fg)]">
          {metric === 'cost' ? (nothingPriced(data) ? t('prefs.usage.noPrice') : formatCost(total, locale)) : <Amount shown={compact(total, locale)} full={whole(total, locale)} />}
        </div>
        <div className={cn(MUTED, 'mt-2 flex flex-col gap-1 px-1')}>
          <p>{tn(metric === 'cost' ? 'prefs.usage.caption.cost' : 'prefs.usage.caption.tokens', sessions, { count: whole(sessions, locale) })}</p>
          {rate !== undefined ? <p>{t('prefs.usage.hitRate', { rate: percent1(rate, locale) })}</p> : null}
          {unpriced.length ? <p>{t('prefs.usage.unpricedLine', { models: unpriced.join(', ') })}</p> : null}
        </div>
      </div>
      <ul id={settingAnchorId(USAGE_BY_AGENT_TITLE)} className="usage-panel scroll-mt-6">
        {rows.map((a) => {
          const value = metricOf(metric, a);
          const noPrice = metric === 'cost' && !a.priced;
          const share = known > 0 && !noPrice ? percent1(value / known, locale) : '';
          return (
            <li key={a.key} className="min-w-0 px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2 text-copy">
                <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: colors.get(a.key) ?? OTHER_COLOR }} />
                <Mark id={a.key} />
                <span className="min-w-0 truncate text-[var(--page-fg)]">{a.name}</span>
                <span className={cn('ms-auto shrink-0 font-semibold tabular-nums', noPrice ? 'text-[var(--page-muted)]' : 'text-[var(--page-fg)]')}>
                  {noPrice ? t('prefs.usage.noPrice') : metric === 'cost' ? formatCost(value, locale) : <Amount shown={compact(value, locale)} full={whole(value, locale)} />}
                </span>
              </div>
              <div className={cn(MUTED, 'mt-1 ps-10 tabular-nums')}>
                {noPrice
                  ? t('prefs.usage.tokens', { tokens: compact(shownTokens(a), locale) })
                  : metric === 'cost'
                    ? t('prefs.usage.shareOfCost', { share, tokens: compact(shownTokens(a), locale) })
                    : t('prefs.usage.shareOfTokens', { share, cost: a.priced ? formatCost(a.costUsd, locale) : t('prefs.usage.noPrice') })}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- the chart ---------- */

const CHART_H = 300;

const longDate = (ts: number) => new Date(ts).toLocaleDateString(intlLocale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function Trend({ data, metric, colors, onViewDaily }: { data: UsageSummary; metric: UsageMetric; colors: Colors; onViewDaily: () => void }) {
  const t = useT();
  const locale = intlLocale();
  const providers = useStore((s) => s.providers);
  const stacks = useMemo(() => chartStacks(data, metric), [data, metric]);
  // no split by agent from the computer: one series in the accent
  const single = !stacks.length;
  const totals = data.series.map((b, i) => (single ? metricOf(metric, b) : stacks.reduce((s, x) => s + (x.values[i] ?? 0), 0)));
  const max = Math.max(0, ...totals);
  const ticks = niceTicks(max);
  const top = ticks.at(-1) || 1;
  const yLabel = (v: number) => (metric === 'cost' ? axisCost(v, locale) : compact(v, locale));
  const valueText = (v: number) => (metric === 'cost' ? formatCost(v, locale) : t('prefs.usage.tokens', { tokens: whole(v, locale) }));
  const [hover, setHover] = useState<number | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = plot.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const xLabel = (ts: number) => (data.bucket === 'month'
    ? new Date(ts).toLocaleDateString(locale, { month: 'short' })
    : data.bucket === 'hour'
      ? new Date(ts).toLocaleTimeString(locale, { hour: 'numeric' })
      : new Date(ts).toLocaleDateString(locale, { month: 'short', day: 'numeric' }));
  const every = labelEvery(data.series.length, width, Math.max(...data.series.map((b) => xLabel(b.start).length)) * 7);
  const tipTitle = (ts: number) => (data.bucket === 'week'
    ? t('prefs.usage.weekOf', { date: new Date(ts).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' }) })
    : data.bucket === 'month'
      ? new Date(ts).toLocaleDateString(locale, { month: 'long', year: 'numeric' })
      : data.bucket === 'hour'
        ? new Date(ts).toLocaleString(locale, { hour: 'numeric', day: 'numeric', month: 'long' })
        : longDate(ts));
  const title = t(`prefs.usage.chart.${metric}.${data.bucket}`);
  const name = (key: string) => providers.find((p) => p.id === key)?.name ?? data.agents.find((a) => a.id === key)?.name.split(' · ')[0] ?? key;
  const onKey = (e: KeyboardEvent) => {
    const n = data.series.length;
    if (!n) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const step = (e.key === 'ArrowRight') !== (document.dir === 'rtl') ? 1 : -1;
      setHover((h) => Math.min(n - 1, Math.max(0, h === null ? (step > 0 ? 0 : n - 1) : h + step)));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      setHover(e.key === 'Home' ? 0 : n - 1);
    } else if (e.key === 'Escape' && hover !== null) {
      e.preventDefault();
      e.stopPropagation();
      setHover(null);
    }
  };
  const h = hover === null ? null : data.series[hover];
  const rows = h && hover !== null
    ? (single ? [] : stacks.map((s) => ({ key: s.key, value: s.values[hover] ?? 0 })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value))
    : [];
  const yWidth = Math.max(...ticks.map((v) => yLabel(v).length)) * 7 + 4;
  return (
    <section className="usage-card flex flex-col">
      <div className="flex h-7 items-center justify-between gap-4 ps-1">
        <h2 className={SECTION_TITLE}>{title}</h2>
        {data.days ? <button type="button" className="usage-top-btn -me-1 text-[13px] text-[var(--page-muted)] hover:text-[var(--page-fg)]" onClick={onViewDaily}>{t('prefs.usage.viewDaily')}</button> : null}
      </div>
      {max <= 0 ? (
        <div className={cn(MUTED, 'mt-2 grid place-items-center tabular-nums')} style={{ height: CHART_H }}>{metric === 'cost' && nothingPriced(data) ? t('prefs.usage.noPrice') : valueText(0)}</div>
      ) : (
        <div
          role="group"
          tabIndex={0}
          aria-label={title}
          aria-description={t('prefs.usage.chartNote')}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          className="relative mt-4 rounded-[10px] outline-none focus-visible:shadow-[0_0_0_1.5px_color-mix(in_srgb,var(--page-fg)_45%,transparent)]"
        >
          <div className="flex" style={{ height: CHART_H }}>
            <div className="relative shrink-0" style={{ width: yWidth }} aria-hidden>
              {ticks.map((v) => (
                <span key={v} className={cn(MUTED, 'absolute end-2 translate-y-1/2 tabular-nums leading-none')} style={{ bottom: `${(v / top) * 100}%` }}>{yLabel(v)}</span>
              ))}
            </div>
            <div ref={plot} className="relative min-w-0 flex-1" onMouseLeave={() => setHover(null)}>
              {ticks.map((v) => (
                <div key={v} aria-hidden className="pointer-events-none absolute inset-x-0 h-px bg-[var(--page-hairline)]" style={{ bottom: `${(v / top) * 100}%` }} />
              ))}
              <div className="absolute inset-0 flex">
                {data.series.map((b, i) => {
                  const sum = totals[i] ?? 0;
                  return (
                    <div key={b.start} className={cn('relative flex h-full min-w-0 flex-1 items-end justify-center', hover === i && 'rounded-[6px] bg-[var(--page-hover)]')} onMouseEnter={() => setHover(i)}>
                      <div className="flex w-[76%] max-w-7 flex-col-reverse overflow-hidden rounded-t-[4px]" style={{ height: `${(sum / top) * 100}%` }}>
                        {single
                          ? <div className="h-full w-full bg-accent" />
                          : stacks.map((s) => {
                            const v = s.values[i] ?? 0;
                            return v > 0 ? <div key={s.key} className="w-full shrink-0" style={{ flexGrow: v, flexBasis: 0, background: colors.get(s.key) ?? OTHER_COLOR }} /> : null;
                          })}
                      </div>
                    </div>
                  );
                })}
              </div>
              {h && hover !== null ? (
                <div
                  role="status"
                  className="page-glass pointer-events-none absolute top-2 z-10 min-w-48 rounded-[12px] p-3 text-[13px] tabular-nums text-[var(--page-fg)]"
                  style={hover < data.series.length / 2 ? { left: `calc(${((hover + 1) / data.series.length) * 100}% + 8px)` } : { right: `calc(${((data.series.length - hover) / data.series.length) * 100}% + 8px)` }}
                >
                  <div className="font-semibold">{tipTitle(h.start)}</div>
                  {rows.length ? (
                    <div className="mt-2 flex flex-col gap-1.5">
                      {rows.map((r) => (
                        <div key={r.key} className="flex items-center gap-2">
                          <Mark id={r.key} size={14} />
                          <span className="min-w-0 flex-1 truncate">{name(r.key)}</span>
                          <span className="shrink-0">{valueText(r.value)}</span>
                        </div>
                      ))}
                      {rows.length >= 2 ? (
                        <div className="mt-0.5 flex items-center gap-2 pt-1.5 text-[var(--page-muted)] shadow-[inset_0_1px_0_var(--page-hairline)]">
                          <span className="flex-1">{t('prefs.usage.total')}</span>
                          <span className="shrink-0">{valueText(totals[hover] ?? 0)}</span>
                        </div>
                      ) : null}
                    </div>
                  ) : <div className="mt-1.5">{valueText(totals[hover] ?? 0)}</div>}
                </div>
              ) : null}
            </div>
          </div>
          <div className="relative mt-2.5 flex h-4" aria-hidden style={{ marginInlineStart: yWidth }}>
            {data.series.map((b, i) => (
              <span key={b.start} className="relative min-w-0 flex-1">
                {(data.series.length - 1 - i) % every === 0 ? (
                  <span className={cn(MUTED, 'absolute top-0 whitespace-nowrap leading-4', i === data.series.length - 1 ? 'end-0' : i === 0 ? 'start-0' : 'left-1/2 -translate-x-1/2')}>{xLabel(b.start)}</span>
                ) : null}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

/* ---------- totals ---------- */

function Totals({ data }: { data: UsageSummary }) {
  const t = useT();
  const locale = intlLocale();
  const x: UsageTotals = data.totals;
  const rate = hitRate(x);
  const n = (v: number) => <Amount shown={compact(v, locale)} full={whole(v, locale)} />;
  const cells: [string, ReactNode][] = [
    [t('prefs.usage.t.shown'), n(shownTokens(x))],
    [t('prefs.usage.t.hit'), rate === undefined ? '-' : percent1(rate, locale)],
    [t('prefs.usage.t.processed'), n(x.tokens)],
    [t('prefs.usage.t.cached'), n(x.cacheRead)],
    [t('prefs.usage.t.uncached'), n(x.input)],
    [t('prefs.usage.t.written'), n(x.cacheWrite)],
    [t('prefs.usage.t.output'), n(x.output)],
    [t('prefs.usage.t.sessions'), n(data.sessions ?? 0)],
    [t('prefs.usage.t.requests'), n(x.requests)],
  ];
  return (
    <section className="usage-card">
      <h2 className={cn(SECTION_TITLE, 'flex h-7 items-center ps-1')}>{t('prefs.title.usage.totals')}</h2>
      <dl className="mt-3 grid grid-cols-1 gap-2 @min-[640px]:grid-cols-3">
        {cells.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-[10px] bg-[var(--page-panel)] px-3 py-2.5">
            <dt className={MUTED}>{label}</dt>
            <dd className="mt-1 truncate text-[24px] leading-[1.2] font-medium tracking-[-0.1px] tabular-nums text-[var(--page-fg)]">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ---------- breakdown ---------- */

export type BreakdownTab = 'model' | 'bot' | 'day' | 'chat';

interface Row { key: string; name: ReactNode; label: string; tokens: number; costUsd: number; cacheRead?: number; output?: number; input?: number; cacheWrite?: number; priced?: boolean; onClick?: () => void }

/** which tab a Settings search result opens on (nav.ts's titles) */
const TAB_OF_TITLE = (): [string, BreakdownTab][] => [[USAGE_BY_MODEL_TITLE, 'model'], [USAGE_BY_BOT_TITLE, 'bot'], [USAGE_BY_CHAT_TITLE, 'chat'], [USAGE_BREAKDOWN_TITLE, 'bot']];

/** a row's cache hit rate from what it has (bots and chats carry no split of their input) */
function rowRate(r: Row): number | undefined {
  if (r.input !== undefined && r.cacheWrite !== undefined && r.cacheRead !== undefined) return hitRate({ input: r.input, cacheRead: r.cacheRead, cacheWrite: r.cacheWrite });
  if (r.cacheRead === undefined || r.output === undefined) return undefined;
  const input = r.tokens - r.output;
  return input > 0 ? r.cacheRead / input : undefined;
}

const Breakdown = forwardRef<HTMLDivElement, { data: UsageSummary; metric: UsageMetric; tab: BreakdownTab; onTab: (t: BreakdownTab) => void }>(function Breakdown({ data, metric, tab, onTab }, ref) {
  const t = useT();
  const locale = intlLocale();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const target = useStore((s) => s.settingsTarget);
  useEffect(() => {
    const hit = TAB_OF_TITLE().find(([title]) => settingAnchorId(title) === target);
    if (hit) onTab(hit[1]);
  }, [target, onTab]);
  const byDir = useMemo(() => new Map(bots.map((b) => [folderName(b.workspace), b])), [bots]);
  const botOf = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const avatar = (b: Bot | undefined) => (b ? <BotAvatar bot={b} size={18} still /> : <span aria-hidden className="size-[18px] shrink-0" />);
  const named = (lead: ReactNode, text: string, sub?: string) => (
    <span className="flex min-w-40 items-center gap-3">
      {lead}
      <span className="min-w-0">
        <span className="block">{text}</span>
        {sub ? <span className="block text-ui text-muted">{sub}</span> : null}
      </span>
    </span>
  );
  const rows: Record<Exclude<BreakdownTab, 'day'>, Row[]> = {
    model: data.models.map((m) => ({ ...m, key: m.model, label: m.name || t('prefs.usage.unknownModel'), name: named(<Mark id={modelAgent(m.model)} />, m.name || t('prefs.usage.unknownModel')) })),
    bot: (data.bots ?? []).filter((b) => b.tokens > 0).map((b) => {
      if (b.dir === USAGE_WORKFLOWS_DIR) return { ...b, key: b.dir, label: t('workflows.title'), name: named(<Icon icon={Waypoints} size={18} className="shrink-0 text-muted" />, t('workflows.title')) };
      const bot = byDir.get(b.dir);
      return { ...b, key: b.dir, label: bot?.name ?? b.dir, name: named(avatar(bot), bot?.name ?? b.dir) };
    }),
    chat: (data.chats ?? []).flatMap((c) => {
      const th = threads.find((x) => x.id === c.threadId);
      if (!th) return [];
      const bot = botOf.get(th.botId);
      return [{ ...c, key: c.threadId, label: threadTitle(th), name: named(avatar(bot), threadTitle(th), bot?.name), onClick: () => ui.openThread(c.threadId) }];
    }),
  };
  const tabs = (['model', 'bot', 'day', 'chat'] as const).filter((k) => (k === 'day' ? !!data.days?.length : rows[k].length > 0) || k === 'bot');
  const shown = tabs.includes(tab) ? tab : 'bot';
  const label: Record<BreakdownTab, string> = { model: t('prefs.usage.col.model'), bot: t('prefs.usage.col.bot'), day: t('prefs.usage.col.day'), chat: t('prefs.usage.col.chat') };
  const known = metric === 'cost' ? data.totals.costUsd : shownTokens(data.totals);

  let head: string[];
  let body: ReactNode[][];
  let clicks: ((() => void) | undefined)[] = [];
  if (shown === 'day') {
    head = [t('prefs.usage.col.date'), t('prefs.usage.col.costUsd'), t('prefs.usage.col.tokens')];
    const days = [...(data.days ?? [])].reverse();
    const unpriced = nothingPriced(data);
    body = days.map((d) => [d.date, unpriced && d.tokens > 0 ? t('prefs.usage.noPrice') : new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 12 }).format(d.costUsd), whole(shownTokens(d), locale)]);
  } else {
    head = [label[shown], t('prefs.usage.col.cost'), t('prefs.usage.col.share'), t('prefs.usage.col.tokens'), t('prefs.usage.t.hit')];
    const sorted = byMetric(rows[shown], metric);
    clicks = sorted.map((r) => r.onClick);
    body = sorted.map((r) => {
      const noPrice = r.priced === false;
      const rate = rowRate(r);
      return [
        r.name,
        noPrice ? t('prefs.usage.noPrice') : formatCost(r.costUsd, locale),
        known > 0 && !(metric === 'cost' && noPrice) ? percent1(metricOf(metric, r) / known, locale) : t('prefs.usage.unavailable'),
        <Amount key="n" shown={compact(shownTokens(r), locale)} full={whole(shownTokens(r), locale)} />,
        rate === undefined ? '-' : percent1(rate, locale),
      ];
    });
  }
  return (
    <section className="usage-card relative">
      {TAB_OF_TITLE().map(([title]) => <span key={title} id={settingAnchorId(title)} aria-hidden className="absolute -top-6" />)}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className={cn(SECTION_TITLE, 'ps-1')}>{USAGE_BREAKDOWN_TITLE}</h2>
        <div className="w-full sm:w-auto">
          <BreakdownTabs label={USAGE_BREAKDOWN_TITLE} value={shown} onChange={onTab} options={tabs.map((k) => ({ value: k, label: label[k] }))} />
        </div>
      </div>
      <div ref={ref} tabIndex={-1} className="outline-none">
        <ScrollTable key={shown} head={head} body={body} clicks={clicks} />
      </div>
    </section>
  );
});

function ScrollTable({ head, body, clicks }: { head: string[]; body: ReactNode[][]; clicks: ((() => void) | undefined)[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState('');
  const measure = () => {
    const el = box.current;
    if (!el) return;
    const left = Math.abs(el.scrollLeft);
    const parts = [left > 1 ? 'start' : '', left + el.clientWidth < el.scrollWidth - 1 ? 'end' : ''].filter(Boolean);
    setFade(parts.join(' '));
  };
  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const last = head.length - 1;
  const cell = (i: number) => cn('px-3 py-2.5 align-middle shadow-[inset_0_-1px_0_var(--page-hairline)] first:rounded-s-[10px] last:rounded-e-[10px]', i === 0 ? 'ps-1 text-start' : 'whitespace-nowrap text-end', i === last && 'pe-1');
  return (
    <div ref={box} onScroll={measure} data-fade={fade} className="usage-scroll usage-in overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-copy tabular-nums">
        <thead>
          <tr>{head.map((h, i) => <th key={h} scope="col" className={cn(cell(i), 'py-2 text-[13px] font-normal text-[var(--page-muted)]')}>{h}</th>)}</tr>
        </thead>
        <tbody className="text-[var(--page-fg-2)] [&>tr:last-child>td]:shadow-none">
          {body.map((r, n) => {
            const open = clicks[n];
            return (
              <tr
                key={n}
                {...(open ? { tabIndex: 0, onClick: open, onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } } : {})}
                className={cn(open && 'cursor-default outline-none hover:[&>td]:bg-[var(--page-hover)] focus-visible:[&>td]:bg-[var(--page-hover)] active:[&>td]:bg-[var(--page-pressed)]')}
              >
                {r.map((v, i) => <td key={i} className={cell(i)}>{v}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- when, and how ---------- */

function Footer({ data, updatedAt }: { data: UsageSummary; updatedAt: number }) {
  const t = useT();
  const locale = intlLocale();
  const day = (ts: number) => new Date(ts).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const time = (ts: number) => new Date(ts).toLocaleString(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
  return (
    <footer className={cn(MUTED, 'flex flex-col gap-3 px-1 pt-2 pb-6')}>
      <div className="flex flex-wrap gap-x-3 gap-y-1">
        {data.since ? <span>{t('prefs.usage.since', { date: day(data.since) })}</span> : null}
        <span>{t('prefs.usage.updated', { time: time(updatedAt) })}</span>
      </div>
      <details className="group">
        <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-[6px] outline-none select-none hover:text-[var(--page-fg)] focus-visible:shadow-[0_0_0_1.5px_color-mix(in_srgb,var(--page-fg)_45%,transparent)] [&::-webkit-details-marker]:hidden">
          {t('prefs.usage.how')}
          <Icon icon={ChevronDown} size={14} className="transition-transform duration-150 group-open:rotate-180" />
        </summary>
        <div className="mt-3 flex max-w-[72ch] flex-col gap-3 leading-[1.6]">
          <p>{t('prefs.usage.how.cost')}</p>
          <p>{t('prefs.usage.how.tokens')}</p>
          <p>{t('prefs.usage.how.hit')}</p>
        </div>
      </details>
    </footer>
  );
}
