import { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { intlLocale, threadTitle } from '@appubot/chat-core';
import { USAGE_WORKFLOWS_DIR, type Bot, type UsageSummary, type UsageTotals } from '@appubot/protocol';
import { ChevronDown, Waypoints } from '../../components/ui/icons';
import { BotAvatar, Icon, cn } from '../../components/ui';
import { tn, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { Chart, ChartGuard } from '../../components/charts/charts';
import { ProviderLogo } from '../providers/providerLogos';
import { BreakdownTabs } from './BreakdownTabs';
import { USAGE_BREAKDOWN_TITLE, USAGE_BY_AGENT_TITLE, USAGE_BY_BOT_TITLE, USAGE_BY_CHAT_TITLE, USAGE_BY_MODEL_TITLE, USAGE_TITLE, settingAnchorId } from '../settings/nav';
import {
  OTHER_COLOR, agentTotals, byMetric, chartStacks, compact, folderName, formatCost, hitRate, metricOf, modelAgent, nothingPriced, percent1,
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

const pad = (n: number) => String(n).padStart(2, '0');
/** a bucket's start as the chart's date label (local day, or day and hour) */
const bucketLabel = (ts: number, hour: boolean) => {
  const d = new Date(ts);
  const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return hour ? `${day}T${pad(d.getHours())}:00` : day;
};

/** the range as the Dashboard's line chart: one smooth line per agent in its colour, with the legend and hover card */
function Trend({ data, metric, colors, onViewDaily }: { data: UsageSummary; metric: UsageMetric; colors: Colors; onViewDaily: () => void }) {
  const t = useT();
  const locale = intlLocale();
  const providers = useStore((s) => s.providers);
  const stacks = useMemo(() => chartStacks(data, metric), [data, metric]);
  const title = t(`prefs.usage.chart.${metric}.${data.bucket}`);
  const name = (key: string) => providers.find((p) => p.id === key)?.name ?? data.agents.find((a) => a.id === key)?.name.split(' · ')[0] ?? key;
  // no split by agent from the computer: one line, the total, in the accent
  const lines = stacks.length
    ? stacks.map((s) => ({ name: name(s.key), values: s.values, color: colors.get(s.key) ?? OTHER_COLOR }))
    : [{ name: t('prefs.usage.total'), values: data.series.map((b) => metricOf(metric, b)), color: 'var(--page-accent)' }];
  const max = Math.max(0, ...lines.flatMap((l) => l.values));
  const chart = useMemo(() => ({
    type: 'line' as const,
    labels: data.series.map((b) => bucketLabel(b.start, data.bucket === 'hour')),
    series: lines.map((l) => ({ name: l.name, values: l.values })),
    ...(metric === 'cost' ? { unit: 'USD' } : {}),
  }), [data, metric, stacks]); // eslint-disable-line react-hooks/exhaustive-deps
  const palette = Object.fromEntries(lines.map((l, i) => [`--chart-${i + 1}`, l.color])) as CSSProperties;
  return (
    <section className="usage-card flex flex-col">
      <div className="flex h-7 items-center justify-between gap-4 ps-1">
        <h2 className={SECTION_TITLE}>{title}</h2>
        {data.days ? <button type="button" className="usage-top-btn -me-1 text-[13px] text-[var(--page-muted)] hover:text-[var(--page-fg)]" onClick={onViewDaily}>{t('prefs.usage.viewDaily')}</button> : null}
      </div>
      {max <= 0 ? (
        <div className={cn(MUTED, 'mt-2 grid place-items-center tabular-nums')} style={{ height: CHART_H }}>
          {metric === 'cost' && nothingPriced(data) ? t('prefs.usage.noPrice') : metric === 'cost' ? formatCost(0, locale) : t('prefs.usage.tokens', { tokens: whole(0, locale) })}
        </div>
      ) : (
        <div className="chart-box mt-3" style={{ height: CHART_H, ...palette }}>
          <ChartGuard><Chart data={chart} title={title} /></ChartGuard>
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
