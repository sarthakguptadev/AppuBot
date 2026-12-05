// Home: the day at a glance. What needs you first (the day's cards, handled in place: features/today), then every bot
// with what it is doing now, the plan limits of the agents, the routines due next, what got done and the computer.
// Two columns on a wide window, one on a narrow one. Everything is read from what the app already holds.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useReducedMotion } from 'motion/react';
import { agentDisplayName, carriesOn, clockHours, formatResetDuration, formatTokens, formatUsd, intlLocale, isDefaultThreadTitle, limitTone, rosterTime, timeUntil, windowLeft, windowOut } from '@appubot/chat-core';
import { shownPreview, stripMarkdown, type Bot, type ProviderLimits, type Routine, type UsageSummary } from '@appubot/protocol';
import { House, RefreshCw } from '../../components/ui/icons';
import { BotAvatar, EmptyState, Icon, Spinner, Tooltip, cn } from '../../components/ui';
import { PAGE_LABEL, PageHeader } from '../../components/layout/PageHeader';
import { loadConversation, openBot } from '../../lib/actions';
import { rpc } from '../../lib/gateway';
import { useNow } from '../../lib/hooks';
import { useRemembered } from '../../lib/remembered';
import { ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { useTodayDemo } from '../../dev/todayDemo';
import { ComputerIcon, useComputers } from '../cloud/ComputerMenu';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { cloudPhase, phaseWords, viewOfSlot } from '../cloud/cloudView';
import { AgentGlyph } from '../providers/ModelPicker';
import { LimitMeter, TONE_TEXT } from '../providers/LimitMeter';
import { useAllLimits } from '../providers/useLimits';
import { TodayFeed, useTodayFeed } from '../today/TodayView';
import * as act from '../today/todayActions';
import { botsNow, comingUp, elapsedText, glance, greetingKey, type BotNow, type BotState, type Glance } from './home';
import './home.css';

const STATE_KEY = { waiting: 'home.state.waiting', replying: 'home.state.replying', thinking: 'home.state.thinking', working: 'home.state.working', idle: 'home.state.idle' } as const satisfies Record<BotState, string>;
const MOOD = { waiting: 'needs-you', replying: 'typing', thinking: 'thinking', working: 'tool', idle: 'rest' } as const;
/** Done today shows this many until opened up */
const DONE_SHOWN = 5;

export function HomeView() {
  const t = useT();
  useTodayDemo();
  // until the computer's first snapshot, the page would show nothing for nothing
  const hydrated = useStore((s) => s.hydrated);
  const bots = useStore((s) => s.bots);
  const feed = useTodayFeed();
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader icon={House} title={t('today.title')} />
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        {!hydrated ? (
          <div className="flex justify-center py-16"><Spinner size={14} className="text-muted" /></div>
        ) : !bots.length && !feed.length ? (
          <EmptyState icon={House} title={t('today.empty')} className="h-full" />
        ) : (
          <div className="@container mx-auto w-full max-w-[1040px] px-6">
            <Greeting />
            <div className="grid grid-cols-1 gap-x-6 @[880px]:grid-cols-[minmax(0,1fr)_minmax(0,340px)]">
              <div className="flex min-w-0 flex-col gap-2.5">
                <TodayFeed />
                <DoneTodaySection />
              </div>
              <div className="flex min-w-0 flex-col gap-2.5">
                <BotsNowSection />
                <UsageSection />
                <ComingUpSection />
                <ComputerSection />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Every bot with what it is doing now, its live step read from its chat's messages. */
function useBotsNow(): BotNow[] {
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const convo = useStore((s) => s.convo);
  const pending = useStore((s) => s.pendingPermissions);
  return useMemo(() => botsNow({
    bots,
    threads,
    messages: (id) => { const c = convo[id]; return c ? c.ids.map((m) => c.byId[m]!).filter(Boolean) : []; },
    waiting: new Set(pending.map((p) => p.threadId)),
  }), [bots, threads, convo, pending]);
}

/** Where each of the day's numbers points on the page. */
const STAT_TARGET = {
  running: '[data-home="bots"]',
  done: '[data-home="done"]',
  failed: '[data-feed-card][data-reason="error"]',
  routines: '[data-routine]',
} as const satisfies Record<keyof Glance, string>;

/** "Good morning" and the day's numbers, quiet, beside it; each number takes you to what it counts. */
function Greeting() {
  const t = useT();
  const now = useNow(60_000);
  const feed = useTodayFeed();
  const rows = useBotsNow();
  const reduce = useReducedMotion();
  const g = useMemo(() => glance({ bots: rows, feed }), [rows, feed]);
  const stats: [keyof Glance, string][] = [['running', t('home.inProgress')], ['done', t('today.done')], ['failed', t('home.failed')], ['routines', t('home.routines')]];
  const go = (key: keyof Glance) => {
    const el = document.querySelector<HTMLElement>(STAT_TARGET[key]);
    if (!el) return;
    el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: key === 'running' || key === 'done' ? 'start' : 'center' });
    if (el.tabIndex >= 0 || el.matches('button')) el.focus({ preventScroll: true });
  };
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-3.5 pt-5 pb-3">
      <h2 className="font-display text-[26px] leading-tight font-semibold tracking-[-0.04em] text-fg">{t(greetingKey(new Date(now).getHours()))}</h2>
      <ul className="-mx-2.5 flex flex-wrap items-center gap-1">
        {stats.map(([key, label]) => {
          const n = g[key];
          return (
            <li key={key} className="flex">
              <button type="button" disabled={!n} onClick={() => go(key)} className="home-stat">
                <span className={cn('text-[17px] font-semibold tabular-nums', key === 'failed' && n ? 'text-danger' : n ? 'text-fg' : 'text-muted')}>{n}</span>
                <span className="text-ui text-muted">{label}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} data-home={id} className="scroll-mt-3">
      <h2 className={cn(PAGE_LABEL, 'px-3.5')}>{title}</h2>
      <div className="home-card squircle flex flex-col">{children}</div>
    </section>
  );
}

/* ---------- bots now ---------- */

function BotsNowSection() {
  const t = useT();
  const convo = useStore((s) => s.convo);
  const now = useNow(1000);
  const rows = useBotsNow();
  // a bot at work shows its live step: its chat's messages come in once
  useEffect(() => {
    for (const r of rows) if (r.threadId && r.state !== 'waiting' && !convo[r.threadId]?.loaded && !convo[r.threadId]?.loading) void loadConversation(r.threadId);
  }, [rows, convo]);
  if (!rows.length) return null;
  const busy = rows.filter((r) => r.state !== 'idle');
  const idle = rows.filter((r) => r.state === 'idle');
  return (
    <Section id="bots" title={t('home.bots')}>
      {busy.map((r) => <BotRow key={r.bot.id} r={r} now={now} />)}
      {idle.length ? (
        <div className={cn('flex min-h-11 items-center gap-3 ps-2.5 pe-2', busy.length && 'home-rule')}>
          <span className="w-[30px] shrink-0 text-center text-note text-muted">{t('home.state.idle')}</span>
          <ul className="flex min-w-0 flex-wrap items-center gap-0.5">
            {idle.map((r) => (
              <li key={r.bot.id} className="flex">
                <Tooltip label={r.bot.name} always>
                  <button type="button" aria-label={r.bot.name} onClick={() => openBot(r.bot.id)} className="home-face">
                    <BotAvatar bot={r.bot} size={24} />
                  </button>
                </Tooltip>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Section>
  );
}

function BotRow({ r, now }: { r: BotNow; now: number }) {
  const t = useT();
  const live = r.state !== 'waiting';
  const doing = [r.title, r.step].filter(Boolean).join(' · ');
  return (
    <button type="button" onClick={() => (r.threadId ? act.open(r.threadId) : openBot(r.bot.id))} className="home-row flex items-center gap-3">
      <BotAvatar bot={r.bot} size={30} mood={MOOD[r.state]} compact />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5 text-ui">
          <span dir="auto" className="shrink-0 truncate font-medium text-fg">{r.bot.name}</span>
          <span className={cn('shrink-0 truncate', live ? 'shimmer text-fg-2' : 'text-attention')}>{t(STATE_KEY[r.state])}</span>
        </span>
        {doing ? <span dir="auto" className="truncate text-note text-muted">{doing}</span> : null}
      </span>
      {r.since ? <span className="shrink-0 text-note tabular-nums text-muted">{elapsedText(r.since, now)}</span> : null}
    </button>
  );
}

/* ---------- done today ---------- */

function DoneTodaySection() {
  const t = useT();
  const feed = useTodayFeed();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const now = useNow(60_000);
  const [all, setAll] = useState(false);
  const done = feed.filter((x) => x.feed === 'done');
  if (!done.length) return null;
  const shown = all ? done : done.slice(0, DONE_SHOWN);
  return (
    <Section id="done" title={t('home.doneToday')}>
      {shown.map((x) => {
        const bot = bots.find((b) => b.id === x.botId);
        const thread = threads.find((th) => th.id === x.threadId);
        const title = x.routine ?? (thread && !isDefaultThreadTitle(thread.title) ? thread.title.trim() : stripMarkdown(shownPreview(thread?.lastMessagePreview)));
        return (
          <button key={x.threadId} type="button" data-routine={x.routine ? '' : undefined} onClick={() => act.open(x.threadId)} className="home-row flex items-center gap-2.5">
            <BotAvatar bot={bot} size={22} still />
            <span dir="auto" className="min-w-0 flex-1 truncate text-ui text-fg">{title}</span>
            <time className="shrink-0 text-note tabular-nums text-muted">{rosterTime(x.at, now)}</time>
          </button>
        );
      })}
      {done.length > DONE_SHOWN ? (
        <button type="button" onClick={() => setAll((a) => !a)} className="home-row text-ui font-medium text-muted hover:text-fg">
          {all ? t('chat.turn.showLess') : t('home.more', { count: done.length - DONE_SHOWN })}
        </button>
      ) : null}
    </Section>
  );
}

/* ---------- model usage ---------- */

const openUsage = () => ui.openSettings('usage');

function UsageSection() {
  const t = useT();
  const supported = useStore((s) => s.limitsSupported);
  const limits = useAllLimits(supported);
  const now = useNow(30_000);
  const { data } = useRemembered<UsageSummary>('usage:today', async () => {
    try { return await rpc('usage.summary', { range: 'today', scope: 'bots' }, { timeoutMs: 120_000 }); } catch { return undefined; }
  });
  const shown = supported ? limits.filter((l) => l.windows.length && l.status !== 'unavailable' && l.status !== 'signed_out') : [];
  const models = (data?.models ?? []).filter((m) => m.tokens > 0).slice(0, 3);
  if (!shown.length && !models.length) return null;
  return (
    <Section id="usage" title={t('home.usage')}>
      {shown.map((l) => <AgentLimits key={l.providerId} l={l} now={now} />)}
      {models.length ? (
        <button type="button" onClick={openUsage} className={cn('home-row flex flex-col gap-1.5', shown.length && 'home-rule')}>
          <span className="text-ui font-medium text-fg">{t('home.today')}</span>
          {models.map((m) => (
            <span key={m.model} className="flex items-center gap-2.5 text-note">
              <span dir="auto" className="min-w-0 flex-1 truncate text-fg-2">{m.name}</span>
              <span className="shrink-0 tabular-nums text-muted">{formatTokens(m.tokens)}</span>
              {m.priced ? <span className="w-12 shrink-0 text-end tabular-nums text-fg-2">{formatUsd(m.costUsd)}</span> : null}
            </span>
          ))}
        </button>
      ) : null}
    </Section>
  );
}

function AgentLimits({ l, now }: { l: ProviderLimits; now: number }) {
  const providers = useStore((s) => s.providers);
  const agent = providers.find((x) => x.id === l.providerId) ?? { id: l.providerId, name: l.providerId };
  return (
    <button type="button" onClick={openUsage} className="home-row flex flex-col gap-1.5">
      <span className="flex min-w-0 items-center gap-2 text-ui">
        <AgentGlyph agent={agent} size={14} />
        <span className="truncate font-medium text-fg">{agentDisplayName(agent, providers)}</span>
        {l.plan ? <span className="ab-pill shrink-0 rounded-md bg-[color-mix(in_srgb,var(--ab-fg)_7%,transparent)] px-1.5 py-px text-[11px] text-fg-2">{l.plan}</span> : null}
      </span>
      {l.windows.map((w) => {
        const left = windowLeft(w, now);
        const out = windowOut(w, now);
        const tone = limitTone(left, out, carriesOn(l));
        const reset = w.resetsAt ? formatResetDuration(w.resetsAt - now) : '';
        return (
          <span key={w.id} className="grid grid-cols-[minmax(0,1fr)_minmax(4.5rem,0.5fr)_2.25rem_3.75rem] items-center gap-2.5 text-note">
            <span className="truncate text-muted">{w.label}</span>
            <LimitMeter left={out ? 0 : left} tone={tone} className="h-[3px] w-full" />
            <span className={cn('text-end tabular-nums', tone === 'ok' ? 'text-fg-2' : TONE_TEXT[tone])}>{out ? '0%' : `${Math.round(left)}%`}</span>
            <span className="flex items-center justify-end gap-1 truncate tabular-nums text-muted">{reset ? <><Icon icon={RefreshCw} size={10} />{reset}</> : null}</span>
          </span>
        );
      })}
    </button>
  );
}

/* ---------- coming up ---------- */

/** "in 25m" within the hour, else the clock time today, else the day and time. */
function dueText(at: number, now: number): string {
  if (at - now < 60 * 60_000) return timeUntil(at, now);
  const d = new Date(at);
  const today = new Date(now).toDateString() === d.toDateString();
  return d.toLocaleString(intlLocale(), { ...(today ? {} : { weekday: 'short' }), hour: 'numeric', minute: '2-digit', ...clockHours() });
}

function ComingUpSection() {
  const t = useT();
  const routines = useStore((s) => s.routines);
  const bots = useStore((s) => s.bots);
  const now = useNow(30_000);
  const next = useMemo(() => comingUp(routines, now), [routines, now]);
  if (!next.length) return null;
  const open = (r: Routine) => { openBot(r.botId); ui.openRight('routines'); };
  return (
    <Section id="coming" title={t('home.comingUp')}>
      {next.map((r) => {
        const bot: Bot | undefined = bots.find((b) => b.id === r.botId);
        return (
          <button key={r.id} type="button" onClick={() => open(r)} className="home-row flex items-center gap-2.5">
            <BotAvatar bot={bot} size={22} still />
            <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
              <span dir="auto" className="min-w-0 truncate text-ui text-fg">{r.name}</span>
              {bot ? <span dir="auto" className="shrink-0 truncate text-note text-muted">{bot.name}</span> : null}
            </span>
            <span className="shrink-0 text-note tabular-nums text-muted">{dueText(r.nextRunAt!, now)}</span>
          </button>
        );
      })}
    </Section>
  );
}

/* ---------- computer ---------- */

function ComputerSection() {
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
    <Section id="computer" title={t('home.computer')}>
      <button type="button" onClick={() => ui.openSettings('computer')} className="home-row flex items-center gap-3">
        <span className="ab-edge grid size-[30px] shrink-0 place-items-center rounded-full bg-surface-2 text-fg-2">
          <ComputerIcon c={{ ...c, warn: false }} size={15} busy={switching && c.kind === 'cloud'} />
        </span>
        <span dir="auto" className="min-w-0 flex-1 truncate text-ui font-medium text-fg">{c.name}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-note text-muted">
          <span aria-hidden className={cn('size-2 rounded-full', dot)} />
          {words}
        </span>
      </button>
    </Section>
  );
}

