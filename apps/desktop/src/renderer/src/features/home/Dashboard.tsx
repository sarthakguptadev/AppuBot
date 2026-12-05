// Home as pictures: the bots' usage drawn in dots (charts.tsx), the day's numbers as tiles, the bots as cards with their
// state and their own usage, the routines due on a timeline, what needs you as cards. Every piece opens what it shows.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { agentDisplayName, carriesOn, clockHours, formatResetDuration, formatTokens, formatUsd, intlLocale, isDefaultThreadTitle, limitTone, rosterTime, timeUntil, usageRanges, windowLeft, windowOut } from '@appubot/chat-core';
import { shownPreview, stripMarkdown, type ProviderLimits, type Routine, type UsageRange, type UsageSummary } from '@appubot/protocol';
import { BotAvatar, Button, Tooltip, cn } from '../../components/ui';
import { SettingsSegmented } from '../../components/ui/SettingsCard';
import { PAGE_LABEL } from '../../components/layout/PageHeader';
import { loadConversation, openBot } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { useRemembered } from '../../lib/remembered';
import { ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { ComputerIcon, useComputers } from '../cloud/ComputerMenu';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { cloudPhase, phaseWords, viewOfSlot } from '../cloud/cloudView';
import { AgentGlyph } from '../providers/ModelPicker';
import { useAllLimits } from '../providers/useLimits';
import { TodayFeed, useTodayFeed } from '../today/TodayView';
import * as act from '../today/todayActions';
import { DitherCanvas } from './DitherCanvas';
import { ink } from './dither';
import { DitherBars, DitherRing, DitherSpark, ShareBar, ShareSwatch } from './charts';
import { botUsage, botsNow, comingUp, timelineMarks, type BotNow, type BotState, type BotUsage } from './home';

const STATE_KEY = { waiting: 'home.state.waiting', replying: 'home.state.replying', thinking: 'home.state.thinking', working: 'home.state.working', idle: 'home.state.idle' } as const satisfies Record<BotState, string>;
const MOOD = { waiting: 'needs-you', replying: 'typing', thinking: 'thinking', working: 'tool', idle: 'rest' } as const;
const openUsage = () => ui.openSettings('usage');

/* ---------- data ---------- */

function useHomeUsage(range: UsageRange): UsageSummary | null {
  const { data } = useRemembered<UsageSummary>(`usage:home:${range}`, async () => {
    try { return await rpc('usage.summary', { range, scope: 'bots' }, { timeoutMs: 120_000 }); } catch { return undefined; }
  });
  return data;
}

function useBotsNow(): BotNow[] {
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const convo = useStore((s) => s.convo);
  const pending = useStore((s) => s.pendingPermissions);
  return useMemo(() => botsNow({
    bots, threads,
    messages: (id) => { const c = convo[id]; return c ? c.ids.map((m) => c.byId[m]!).filter(Boolean) : []; },
    waiting: new Set(pending.map((p) => p.threadId)),
  }), [bots, threads, convo, pending]);
}

const bucketTip = (start: number, bucket: UsageSummary['bucket']): string =>
  bucket === 'hour'
    ? new Date(start).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() })
    : new Date(start).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short' });
const axisText = (start: number, bucket: UsageSummary['bucket']): string =>
  bucket === 'hour'
    ? new Date(start).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() })
    : new Date(start).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short' });

/** The bucket of now (today's hour, or today) in a summary's series. */
function nowIndex(s: UsageSummary): number {
  const now = Date.now();
  let i = s.series.length - 1;
  while (i > 0 && s.series[i]!.start > now) i--;
  return i;
}

/* ---------- pieces ---------- */

function Card({ id, children, className, label }: { id?: string; children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label} data-home={id} className={cn('home-card squircle flex min-w-0 flex-col', className)}>
      {label ? <h2 className="px-2.5 pt-1.5 pb-1 text-note font-medium text-muted/80">{label}</h2> : null}
      {children}
    </section>
  );
}

/** A number with its label and a picture under it; a button opening what it counts, or a card whose picture opens things itself. */
function Tile({ label, value, tone, onClick, children }: { label: string; value: string; tone?: 'attention'; onClick?: () => void; children?: ReactNode }) {
  const body = (
    <>
      <span className="text-note text-muted">{label}</span>
      <span className={cn('font-display text-[26px] leading-none font-semibold tracking-[-0.03em] tabular-nums', tone === 'attention' ? 'text-attention' : 'text-fg')}>{value}</span>
      <span className="mt-auto block min-h-7 w-full">{children}</span>
    </>
  );
  return onClick
    ? <button type="button" onClick={onClick} className="home-tile squircle flex min-w-0 flex-col gap-2 text-start">{body}</button>
    : <div className="home-tile home-tile-still squircle flex min-w-0 flex-col gap-2">{body}</div>;
}

/** Tokens per hour or day, the bucket of now in orange. */
function UsageBars({ s, height = 132 }: { s: UsageSummary; height?: number }) {
  const t = useT();
  const values = s.series.map((b) => b.tokens);
  const tips = s.series.map((b) => `${bucketTip(b.start, s.bucket)} · ${t('prefs.usage.tokens', { tokens: formatTokens(b.tokens) })}`);
  const ticks = [0, Math.floor((s.series.length - 1) / 2), s.series.length - 1];
  return (
    <div className="flex flex-col gap-1.5">
      <DitherBars values={values} tips={tips} picked={nowIndex(s)} onPick={openUsage} height={height} />
      <div className="relative h-4 text-[11px] tabular-nums text-muted">
        {ticks.map((i, n) => (
          <span key={i} className={cn('absolute top-0', n === 0 ? 'start-0' : n === 1 ? 'start-1/2 -translate-x-1/2 rtl:translate-x-1/2' : 'end-0')}>{s.series[i] ? axisText(s.series[i]!.start, s.bucket) : ''}</span>
        ))}
      </div>
    </div>
  );
}

/** The models' shares as one bar, with the top three named. */
function ModelShare({ s }: { s: UsageSummary }) {
  const rows = s.models.filter((m) => m.tokens > 0);
  if (!rows.length) return null;
  const top = rows.slice(0, 3);
  const rest = rows.slice(3).reduce((n, m) => n + m.tokens, 0);
  const shares = [...top.map((m) => m.tokens), ...(rest ? [rest] : [])];
  const total = shares.reduce((a, b) => a + b, 0);
  return (
    <button type="button" onClick={openUsage} className="home-row flex flex-col gap-2">
      <ShareBar shares={shares} height={8} className="w-full" />
      <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-note">
        {top.map((m, i) => (
          <span key={m.model} className="flex min-w-0 items-center gap-1.5">
            <ShareSwatch index={i} />
            <span dir="auto" className="truncate text-fg-2">{m.name}</span>
            <span className="tabular-nums text-muted">{Math.round((m.tokens / total) * 100)}%</span>
          </span>
        ))}
      </span>
    </button>
  );
}

/** A ring per agent with plan limits (its tightest window, filled with what's left) and one for the cloud's included Claude. */
function Rings({ size = 76, className }: { size?: number; className?: string }) {
  const t = useT();
  const supported = useStore((s) => s.limitsSupported);
  const limits = useAllLimits(supported);
  const providers = useStore((s) => s.providers);
  const credit = useCloud((s) => s.view?.computer?.credit);
  const now = useNow(30_000);
  const shown = supported ? limits.filter((l) => l.windows.length && l.status !== 'unavailable' && l.status !== 'signed_out') : [];
  const rings: { key: string; glyph?: ReactNode; name: string; left: number; tone: 'ok' | 'low' | 'out'; sub: string; tip: string }[] = shown.map((l: ProviderLimits) => {
    const w = [...l.windows].sort((a, b) => windowLeft(a, now) - windowLeft(b, now))[0]!;
    const out = windowOut(w, now);
    const left = out ? 0 : windowLeft(w, now);
    const tone = limitTone(left, out, carriesOn(l));
    const agent = providers.find((x) => x.id === l.providerId) ?? { id: l.providerId, name: l.providerId };
    const reset = w.resetsAt ? formatResetDuration(w.resetsAt - now) : '';
    return { key: l.providerId, glyph: <AgentGlyph agent={agent} size={12} />, name: agentDisplayName(agent, providers), left, tone: tone === 'ok' ? 'ok' : tone === 'out' ? 'out' : 'low', sub: w.label, tip: [w.label, reset].filter(Boolean).join(' · ') };
  });
  if (credit && !credit.ended && credit.budgetCents > 0) {
    const left = Math.max(0, 100 - (credit.usedCents / credit.budgetCents) * 100);
    rings.push({ key: 'credit', name: t('billing.fact.launchBonus'), left: credit.exhausted ? 0 : left, tone: credit.exhausted ? 'out' : left <= 20 ? 'low' : 'ok', sub: timeUntil(credit.resetsAt, now), tip: timeUntil(credit.resetsAt, now) });
  }
  if (!rings.length) return null;
  return (
    <Card id="limits" label={t('home.limits')} className={className}>
    <div className="grid grid-cols-[repeat(auto-fill,minmax(112px,1fr))] gap-1">
      {rings.map((r) => (
        <button key={r.key} type="button" onClick={r.key === 'credit' ? () => ui.openBilling() : openUsage} data-tip={r.tip} className="home-row flex flex-col items-center gap-2 py-3">
          <DitherRing value={r.left / 100} size={size} tone={r.tone}>
            <span className={cn('text-[15px] font-semibold tabular-nums', r.tone === 'ok' ? 'text-fg' : r.tone === 'low' ? 'text-attention' : 'text-danger')}>{Math.round(r.left)}%</span>
          </DitherRing>
          <span className="flex max-w-full min-w-0 flex-col items-center">
            <span className="flex max-w-full min-w-0 items-center gap-1.5 text-note">
              {r.glyph}
              <span dir="auto" className="truncate font-medium text-fg">{r.name}</span>
            </span>
            <span className="max-w-full truncate text-[11px] text-muted">{r.sub}</span>
          </span>
        </button>
      ))}
    </div>
    </Card>
  );
}

/** No use yet: a quiet glow of dots and the way to start. */
function EmptyUsage({ height }: { height: number }) {
  const t = useT();
  const bot = useStore((s) => s.bots[0]);
  return (
    <div className="relative grid place-items-center" style={{ height }}>
      <DitherCanvas className="absolute inset-x-0 bottom-0 h-1/2" deps={[]} sampler={(w, h) => (x, y) => {
        const d = Math.hypot((x - w / 2) / (w * 0.4), (y - h) / h);
        return d >= 1 ? -1 : ink(0, 0.4 * (1 - d) ** 1.8);
      }} />
      {bot ? <Button size="sm" variant="primary" className="relative -mt-10" onClick={() => openBot(bot.id)}>{t('onboarding.done.sayHi', { name: bot.name })}</Button> : null}
    </div>
  );
}

/** A bot as a small card: its face and state, its tokens as a curve. */
function BotTile({ r, use }: { r: BotNow; use?: BotUsage }) {
  const t = useT();
  const busy = r.state !== 'idle';
  return (
    <button type="button" onClick={() => (r.threadId ? act.open(r.threadId) : openBot(r.bot.id))} className="home-tile squircle flex min-w-0 flex-col gap-2.5 text-start">
      <span className="flex min-w-0 items-center gap-2.5">
        <BotAvatar bot={r.bot} size={28} mood={MOOD[r.state]} compact />
        <span className="flex min-w-0 flex-col">
          <span dir="auto" className="truncate text-ui font-medium text-fg">{r.bot.name}</span>
          <span className={cn('flex items-center gap-1.5 truncate text-note', r.state === 'waiting' ? 'text-attention' : busy ? 'text-fg-2' : 'text-muted')}>
            <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', r.state === 'waiting' ? 'bg-attention' : busy ? 'bg-success' : 'bg-[color-mix(in_srgb,var(--ab-fg)_25%,transparent)]')} />
            <span className={cn('truncate', busy && r.state !== 'waiting' && 'shimmer')}>{t(STATE_KEY[r.state])}</span>
          </span>
        </span>
      </span>
      <span className="flex items-end gap-2">
        <DitherSpark values={use?.series ?? []} height={24} inkIndex={1} className="min-w-0 flex-1" />
        <span className="shrink-0 text-note tabular-nums text-muted">{use ? formatTokens(use.tokens) : ''}</span>
      </span>
    </button>
  );
}

/** The next day's routines on a line from now, each its bot's face; a click opens the bot's routines. */
function Timeline() {
  const routines = useStore((s) => s.routines);
  const bots = useStore((s) => s.bots);
  const now = useNow(60_000);
  const next = useMemo(() => comingUp(routines, now, 12), [routines, now]);
  const span = 24 * 60 * 60_000;
  const marks = timelineMarks(next, now, span, 0.06);
  if (!marks.length) return null;
  const lanes = Math.max(...marks.map((m) => m.lane)) + 1;
  const open = (r: Routine) => { openBot(r.botId); ui.openRight('routines'); };
  const hours = [0, 6, 12, 18, 24].map((h) => now + h * 60 * 60_000);
  return (
    <div className="px-2.5 pt-1 pb-2">
      <div className="relative" style={{ height: lanes * 30 + 10 }}>
        <span aria-hidden className="absolute inset-x-0 bottom-1 h-px bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]" />
        <span aria-hidden className="absolute start-0 bottom-0 size-[9px] rounded-full bg-[#FF7A1F]" />
        {marks.map(({ r, at, lane }) => {
          const bot = bots.find((b) => b.id === r.botId);
          return (
            <Tooltip key={r.id} label={`${r.name} · ${timeUntil(r.nextRunAt!, now)}`} always>
              <button type="button" aria-label={r.name} onClick={() => open(r)} className="home-face absolute size-7 -translate-x-1/2 rtl:translate-x-1/2" style={{ insetInlineStart: `${at * 100}%`, bottom: 8 + lane * 30 }}>
                <BotAvatar bot={bot} size={22} still />
              </button>
            </Tooltip>
          );
        })}
      </div>
      <div className="relative mt-1 h-4 text-[11px] tabular-nums text-muted">
        {hours.map((h, i) => (
          <span key={i} className={cn('absolute top-0', i === 0 ? 'start-0' : i === 4 ? 'end-0' : '-translate-x-1/2 rtl:translate-x-1/2')} style={i > 0 && i < 4 ? { insetInlineStart: `${i * 25}%` } : undefined}>
            {new Date(h).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() })}
          </span>
        ))}
      </div>
    </div>
  );
}

/** What got done today as faces in a row, each opening its chat. */
function DoneFaces({ max = 9 }: { max?: number }) {
  const feed = useTodayFeed();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const now = useNow(60_000);
  const done = feed.filter((x) => x.feed === 'done');
  if (!done.length) return null;
  return (
    <span className="flex flex-wrap items-center gap-0.5">
      {done.slice(0, max).map((x) => {
        const bot = bots.find((b) => b.id === x.botId);
        const thread = threads.find((th) => th.id === x.threadId);
        const title = x.routine ?? (thread && !isDefaultThreadTitle(thread.title) ? thread.title.trim() : stripMarkdown(shownPreview(thread?.lastMessagePreview)));
        return (
          <Tooltip key={x.threadId} label={`${title} · ${rosterTime(x.at, now)}`} always>
            <button type="button" aria-label={title} onClick={() => act.open(x.threadId)} className="home-face size-7">
              <BotAvatar bot={bot} size={20} still />
            </button>
          </Tooltip>
        );
      })}
    </span>
  );
}

/** Replies not read yet and routine results, as small cards: face, chat, a line. */
function UnreadTiles() {
  const feed = useTodayFeed();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const now = useNow(60_000);
  const rows = feed.filter((x) => x.feed === 'replies' || x.feed === 'info');
  if (!rows.length) return null;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
      {rows.map((x) => {
        const bot = bots.find((b) => b.id === x.botId);
        const thread = threads.find((th) => th.id === x.threadId);
        const title = x.routine ?? (thread && !isDefaultThreadTitle(thread.title) ? thread.title.trim() : bot?.name ?? '');
        const line = stripMarkdown(shownPreview(thread?.lastMessagePreview));
        return (
          <button key={x.threadId} type="button" onClick={() => act.open(x.threadId)} className="home-tile squircle flex min-w-0 flex-col gap-1.5 text-start">
            <span className="flex min-w-0 items-center gap-2">
              <BotAvatar bot={bot} size={20} still />
              <span dir="auto" className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{title}</span>
              {x.feed === 'replies' ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-[#FF7A1F]" /> : null}
              <time className="shrink-0 text-note tabular-nums text-muted">{rosterTime(x.at, now)}</time>
            </span>
            <span dir="auto" className="line-clamp-2 text-note text-fg-2">{line}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The computer on screen and whether it's awake, as a capsule that opens its settings. */
function ComputerPill() {
  const t = useT();
  const { computers, switching } = useComputers();
  const conn = useStore((s) => s.conn);
  const account = useCloud((s) => s.view);
  const team = useCloudLink((s) => s.team);
  const c = computers.find((x) => x.current);
  if (!c) return null;
  const view = viewOfSlot(account, team);
  const down = conn !== 'connected';
  // one of the person's servers says Online, Offline or Paused; a cloud computer its phase
  const phase = c.kind === 'cloud' && !c.server ? cloudPhase(view) : null;
  const words = down ? t('common.reconnecting') : c.server ? t(`shared.server.${c.server}`) : phase && phase !== 'running' ? phaseWords(phase, view).label : t('cloud.view.awake');
  const quiet = 'bg-[color-mix(in_srgb,var(--ab-fg)_30%,transparent)]';
  const dot = down ? 'bg-attention' : c.server ? (c.server === 'online' ? 'bg-success' : c.server === 'offline' ? quiet : 'bg-attention') : !phase || phase === 'running' ? 'bg-success' : phase === 'asleep' || phase === 'stopped' ? quiet : 'bg-attention';
  return (
    <button type="button" onClick={() => ui.openSettings('computer')} data-tip={words} className="home-stat max-w-[240px] text-ui text-fg-2">
      <ComputerIcon c={{ ...c, warn: false }} size={14} busy={switching && c.kind === 'cloud'} />
      <span dir="auto" className="min-w-0 truncate">{c.name}</span>
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', dot)} />
    </button>
  );
}

function RangePicker({ value, onChange }: { value: UsageRange; onChange: (r: UsageRange) => void }) {
  const t = useT();
  return <SettingsSegmented label={t('prefs.usage.range')} value={value} onChange={onChange} options={usageRanges().map((r) => ({ value: r.id, label: r.label }))} />;
}

function Label({ children }: { children: ReactNode }) {
  return <h2 className={cn(PAGE_LABEL, 'px-3.5')}>{children}</h2>;
}

/* ---------- the page ---------- */

function useDash() {
  const [range, setRange] = useState<UsageRange>('7d');
  const s = useHomeUsage(range);
  const rows = useBotsNow();
  const bots = useStore((st) => st.bots);
  const convo = useStore((st) => st.convo);
  const uses = useMemo(() => botUsage(bots, s?.bots), [bots, s]);
  const feed = useTodayFeed();
  useEffect(() => {
    for (const r of rows) if (r.threadId && r.state !== 'waiting' && !convo[r.threadId]?.loaded && !convo[r.threadId]?.loading) void loadConversation(r.threadId);
  }, [rows, convo]);
  const needs = feed.filter((x) => x.feed === 'needs');
  const done = feed.filter((x) => x.feed === 'done');
  return { range, setRange, s, rows, uses, needs, done };
}

const scrollTo = (sel: string) => document.querySelector<HTMLElement>(sel)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** Tiles first, then the chart beside the rings, the bots as cards, what needs you beside the timeline. */
export function HomeDashboard({ greeting }: { greeting: ReactNode }) {
  const t = useT();
  const d = useDash();
  const s = d.s;
  const empty = !s || s.totals.tokens === 0;
  // a new computer: nothing used and nothing on the day yet, so the numbers would all be naught
  const fresh = !!s && empty && !d.needs.length && !d.done.length;
  return (
    <div className="@container mx-auto flex w-full max-w-[1040px] flex-col gap-3 px-6">
      <div className="flex flex-wrap items-end justify-between gap-3 px-3.5 pt-5">
        {greeting}
        <div className="flex items-center gap-2"><ComputerPill /><RangePicker value={d.range} onChange={d.setRange} /></div>
      </div>
      {fresh ? null : <section data-home="tiles" aria-label={t('today.title')} className="grid grid-cols-2 gap-3 @[560px]:grid-cols-4">
        <Tile label={t('home.tokens')} value={s ? formatTokens(s.totals.tokens) : '–'} onClick={openUsage}><DitherSpark values={s?.series.map((b) => b.tokens) ?? []} /></Tile>
        <Tile label={t('prefs.usage.cost')} value={s ? formatUsd(s.totals.costUsd) : '–'} onClick={openUsage}><DitherSpark values={s?.series.map((b) => Math.round(b.costUsd * 1000)) ?? []} /></Tile>
        <Tile label={t('today.done')} value={String(d.done.length)}>
          <DoneFaces max={7} />
        </Tile>
        <Tile label={t('sidebar.needsYou')} value={String(d.needs.length)} tone={d.needs.length ? 'attention' : undefined} onClick={d.needs.length ? () => scrollTo('[data-home="needs"]') : undefined}>
          <span className="flex -space-x-1.5 rtl:space-x-reverse">{d.needs.slice(0, 6).map((x) => { const bot = d.rows.find((r) => r.bot.id === x.botId)?.bot; return <BotAvatar key={x.threadId} bot={bot} size={22} still />; })}</span>
        </Tile>
      </section>}
      <div className="grid grid-cols-1 gap-3 @[760px]:grid-cols-[minmax(0,1fr)_auto]">
        <Card id="usage" label={t('home.tokens')}>
          <div className="px-2.5 pt-1 pb-1">{!s ? <div className="h-[156px]" /> : empty ? <EmptyUsage height={156} /> : <UsageBars s={s} height={140} />}</div>
          {s ? <ModelShare s={s} /> : null}
        </Card>
        <Rings className="@[760px]:w-[280px]" />
      </div>
      {d.rows.length ? (
        <section data-home="bots" aria-label={t('home.bots')}>
          <Label>{t('home.bots')}</Label>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(176px,1fr))] gap-2">
            {d.rows.map((r) => <BotTile key={r.bot.id} r={r} use={d.uses.get(r.bot.id)} />)}
          </div>
        </section>
      ) : null}
      <div className="grid grid-cols-1 gap-x-3 @[760px]:grid-cols-[minmax(0,1fr)_auto]">
        <div data-home="needs" className="flex min-w-0 flex-col gap-2.5">
          <TodayFeed groups={['needs']} />
          <UnreadBlock />
        </div>
        <ComingUpBlock />
      </div>
    </div>
  );
}

function UnreadBlock() {
  const t = useT();
  const feed = useTodayFeed();
  if (!feed.some((x) => x.feed === 'replies' || x.feed === 'info')) return null;
  return <><Label>{t('today.replies')}</Label><UnreadTiles /></>;
}

function ComingUpBlock() {
  const t = useT();
  const routines = useStore((s) => s.routines);
  const now = useNow(60_000);
  if (!comingUp(routines, now, 12).some((r) => r.nextRunAt! - now <= 86_400_000)) return null;
  return <section data-home="coming" aria-label={t('home.comingUp')} className="min-w-0 @[760px]:w-[280px]"><Label>{t('home.comingUp')}</Label><Card><Timeline /></Card></section>;
}
