import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { LimitWindow, Provider, ProviderLimits } from '@appubot/protocol';
import { agentDisplayName, extraUsageText, intlLocale, limitsStatusText, providerMark, resetText } from '@appubot/chat-core';
import { providerBase } from '@appubot/protocol';
import { create } from 'zustand';
import { Eye, EyeOff, Gauge, SquareTerminal } from '../ui/icons';
import { Icon, Tooltip, cn } from '../ui';
import { tn, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { ProviderLogo, RegistryIcon } from '../../features/providers/providerLogos';
import { useNow } from '../../features/providers/useLimits';
import { openUsage } from '../../features/usage/usageFocus';
import { togglePace, useUsagePace } from './usagePace';
import './usageRings.css';
import { agentTexts, countdownParts, fitRings, leftOf, ringSlots, timeLeftOf, toneOf, usageRing, usageRings, windowName, type AgentText, type RingEntry, type RingTone, type UsageRing } from './usageRingModel';

/*
 * The rail's plan-limit rings, above its foot: one per signed-in account with numbers, two arcs of what is left (the
 * longer window outside, the shorter inside), the agent's mark in the middle. Hovering one (or focusing it) opens a
 * card of its windows beside it; a click opens Usage. With too little room an agent's accounts fold into one ring,
 * then the rings with the most left go behind "+N".
 */

const SIZE = 34;
const STROKE = 2.25;
const INSET = 4.5;
const TICK = 3.75;
const OPEN_MS = 250;
const CLOSE_MS = 75;

const ARC: Record<RingTone, string> = { ok: 'text-success', low: 'text-attention', out: 'text-danger' };
const BAR: Record<RingTone, string> = { ok: 'bg-fg-2', low: 'bg-attention', out: 'bg-danger' };
const PCT: Record<RingTone, string> = { ok: 'text-fg', low: 'text-attention', out: 'text-danger' };

/* ---------- which card is open ---------- */

const useRailCard = create<{ key: string | null; rect: DOMRect | null }>()(() => ({ key: null, rect: null }));
let openTimer: ReturnType<typeof setTimeout> | null = null;
let closeTimer: ReturnType<typeof setTimeout> | null = null;
const clear = () => { if (openTimer) clearTimeout(openTimer); if (closeTimer) clearTimeout(closeTimer); openTimer = closeTimer = null; };
function cardIn(key: string, el: HTMLElement) {
  clear();
  const show = () => useRailCard.setState({ key, rect: el.getBoundingClientRect() });
  // once a card is open, the next ring's opens at once
  if (useRailCard.getState().key) show(); else openTimer = setTimeout(show, OPEN_MS);
}
function cardOut() {
  clear();
  closeTimer = setTimeout(() => useRailCard.setState({ key: null, rect: null }), CLOSE_MS);
}
const cardStay = () => clear();

/* ---------- the ring ---------- */

/** the agent's mark in its brand colour (else the text's), a registry agent's own icon, else a terminal prompt */
function Mark({ p, size = 12 }: { p: Provider; size?: number }) {
  const id = providerBase(p.id);
  if (providerMark(id)) return <ProviderLogo id={id} size={size} className="text-fg" />;
  if (p.iconSvg) return <RegistryIcon svg={p.iconSvg} size={size} className="text-fg" />;
  return <Icon icon={SquareTerminal} size={size} className="text-fg" />;
}

function Gauge2({ ring, pace }: { ring: UsageRing; pace: boolean }) {
  const c = SIZE / 2;
  return (
    <svg aria-hidden width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} className="pointer-events-none absolute inset-px">
      {ring.failed ? (
        <circle cx={c} cy={c} r={c - STROKE / 2} fill="none" strokeWidth={STROKE} stroke="currentColor" strokeDasharray="2 4" className="opacity-35" />
      ) : ring.arcs.map((a, i) => {
        const r = c - STROKE / 2 - i * INSET;
        const len = 2 * Math.PI * r;
        const tickAt = a.timeLeft !== undefined ? a.timeLeft * 2 * Math.PI - Math.PI / 2 : null;
        return (
          <g key={a.window.id}>
            <circle cx={c} cy={c} r={r} fill="none" strokeWidth={STROKE} stroke="currentColor" className="opacity-15" />
            {a.left > 0 ? (
              <circle
                cx={c} cy={c} r={r} fill="none" strokeWidth={STROKE} stroke="currentColor" strokeLinecap="round"
                strokeDasharray={`${(a.left / 100) * len} ${len}`} transform={`rotate(-90 ${c} ${c})`}
                className={cn('transition-[stroke-dasharray] duration-500 ease-out motion-reduce:transition-none', ARC[a.tone])}
              />
            ) : null}
            {pace && tickAt !== null ? (
              <line
                x1={c + (r - TICK / 2) * Math.cos(tickAt)} y1={c + (r - TICK / 2) * Math.sin(tickAt)}
                x2={c + (r + TICK / 2) * Math.cos(tickAt)} y2={c + (r + TICK / 2) * Math.sin(tickAt)}
                stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" className="text-fg"
              />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

/** what a screen reader hears: each account and its windows' percent left, then that a click opens Usage */
function useRingLabel(entry: RingEntry): string {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const now = useNow(30_000);
  const parts = entry.accounts.map(({ provider, limits }) => {
    const name = agentDisplayName(provider, providers);
    const windows = limits.windows.map((w) => `${windowLabel(t, w)} ${t('prefs.usage.rail.left', { percent: leftOf(w, limits, now) })}`).join(', ');
    return windows ? `${name}: ${windows}` : name;
  });
  return `${parts.join('; ')}. ${t('prefs.usage.rail.opens')}`;
}

function RingButton({ entry }: { entry: RingEntry }) {
  const pace = useUsagePace((s) => !!s.on[entry.key]);
  const open = useRailCard((s) => s.key === entry.key);
  const label = useRingLabel(entry);
  return (
    <button
      type="button"
      aria-label={label}
      aria-expanded={open}
      onClick={() => openUsage()}
      onPointerEnter={(e) => cardIn(entry.key, e.currentTarget)}
      onPointerLeave={cardOut}
      onFocus={(e) => cardIn(entry.key, e.currentTarget)}
      onBlur={cardOut}
      className="ab-press no-drag relative grid size-9 shrink-0 place-items-center rounded-full text-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
      data-provider={entry.key}
    >
      <Gauge2 ring={entry.ring} pace={pace} />
      <Mark p={entry.accounts[0]!.provider} />
    </button>
  );
}

function MoreButton({ hidden }: { hidden: RingEntry[] }) {
  const t = useT();
  const count = hidden.reduce((n, e) => n + e.accounts.length, 0);
  return (
    <button
      type="button"
      aria-label={tn('prefs.usage.rail.more', count)}
      onClick={() => openUsage()}
      onPointerEnter={(e) => cardIn('+more', e.currentTarget)}
      onPointerLeave={cardOut}
      onFocus={(e) => cardIn('+more', e.currentTarget)}
      onBlur={cardOut}
      className="ab-press no-drag relative grid size-9 shrink-0 place-items-center rounded-full outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
    >
      <svg aria-hidden width={SIZE} height={SIZE} className="pointer-events-none absolute inset-px">
        <circle cx={SIZE / 2} cy={SIZE / 2} r={SIZE / 2 - STROKE / 2} fill="none" strokeWidth={STROKE} stroke="currentColor" className="text-fg opacity-15" />
      </svg>
      <span className="text-ui font-semibold tabular-nums text-fg-2">{t('prefs.usage.rail.plus', { count })}</span>
    </button>
  );
}

/** a custom agent with a usage command: a terminal prompt whose card shows its last answer */
function AgentTextButton({ p }: { p: Provider }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const open = useRailCard((s) => s.key === `text:${p.id}`);
  return (
    <button
      type="button"
      aria-label={`${agentDisplayName(p, providers)}. ${t('prefs.usage.rail.opens')}`}
      aria-expanded={open}
      onClick={() => openUsage()}
      onPointerEnter={(e) => cardIn(`text:${p.id}`, e.currentTarget)}
      onPointerLeave={cardOut}
      onFocus={(e) => cardIn(`text:${p.id}`, e.currentTarget)}
      onBlur={cardOut}
      className="ab-press no-drag grid size-9 shrink-0 place-items-center rounded-full text-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
      data-provider={p.id}
    >
      <Icon icon={SquareTerminal} size={16} />
    </button>
  );
}

/* ---------- the card ---------- */

type T = ReturnType<typeof useT>;
/** a window's name from its length */
export function windowLabel(t: T, w: LimitWindow): string {
  const n = windowName(w.minutes);
  if (n.kind === 'hours' || n.kind === 'minutes') return t(`prefs.usage.rail.w.${n.kind}`, { count: n.count });
  return t(`prefs.usage.rail.w.${n.kind}`);
}

function countdown(t: T, ms: number): string {
  const p = countdownParts(ms);
  if (!p) return '';
  return p.d ? t('prefs.usage.rail.cd.dh', { d: p.d, h: p.h }) : p.h ? t('prefs.usage.rail.cd.hm', { h: p.h, m: p.m }) : t('prefs.usage.rail.cd.m', { m: p.m });
}

/** a window's group: none for the windows that count every model, else the models it names */
export const groupOf = (w: LimitWindow): string => (w.scope.kind === 'all' || w.scope.kind === 'rest' ? '' : (w.label.split(' · ')[1] ?? w.models ?? w.label));

function WindowLine({ w, l, pace, now, label }: { w: LimitWindow; l: ProviderLimits; pace: boolean; now: number; label: string }) {
  const t = useT();
  const left = leftOf(w, l, now);
  const tone = toneOf(left);
  const timeLeft = timeLeftOf(w, now);
  const reset = w.resetsAt ? countdown(t, w.resetsAt - now) : '';
  return (
    <>
      <span aria-hidden />
      <span className="min-w-0 truncate text-ui text-muted">{label}</span>
      <span className="relative h-1 min-w-8 rounded-full bg-[var(--ab-hairline)]">
        <span className={cn('absolute inset-y-0 start-0 rounded-full', BAR[tone])} style={{ width: `${left}%` }} />
        {pace && timeLeft !== undefined ? <span className="absolute -inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-fg" style={{ insetInlineStart: `${timeLeft * 100}%` }} /> : null}
      </span>
      <span className={cn('text-end text-ui font-semibold whitespace-nowrap tabular-nums', PCT[tone])}>{t('prefs.usage.rail.left', { percent: left })}</span>
      {reset ? (
        <Tooltip label={new Date(w.resetsAt!).toLocaleString(intlLocale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} side="top" always>
          <span className="text-end text-ui whitespace-nowrap tabular-nums text-muted">{reset}</span>
        </Tooltip>
      ) : <span />}
    </>
  );
}

/** one account's windows as the rail's card lists them (its name, each window's meter, left and countdown, the pace switch) */
export function AccountBlock({ provider, limits }: { provider: Provider; limits: ProviderLimits }) {
  const t = useT();
  const providers = useStore((s) => s.providers);
  const now = useNow(30_000);
  const pace = useUsagePace((s) => !!s.on[provider.id]);
  const name = agentDisplayName(provider, providers);
  const canPace = limits.windows.some((w) => w.minutes && w.resetsAt);
  const windows = [...limits.windows].sort((a, b) => (a.minutes ?? Infinity) - (b.minutes ?? Infinity));
  const groups = new Map<string, LimitWindow[]>();
  for (const w of windows) groups.set(groupOf(w), [...(groups.get(groupOf(w)) ?? []), w]);
  const rows: ReactNode[] = [];
  for (const [g, ws] of [...groups.entries()].sort(([a], [b]) => (a === '' ? -1 : b === '' ? 1 : 0))) {
    if (g && ws.length > 1) rows.push(<span key={`g:${g}`} className="col-start-2 col-end-6 truncate text-ui text-fg-2">{g}</span>);
    for (const w of ws) rows.push(<WindowLine key={w.id} w={w} l={limits} pace={pace} now={now} label={g && ws.length === 1 ? g : windowLabel(t, w)} />);
  }
  const status = !limits.windows.length
    ? limits.status === 'error'
      ? [limits.message ?? t('prefs.usage.rail.st.failed'), t('prefs.usage.unavailable')]
      : [limitsStatusText(limits, now) || t('prefs.usage.rail.st.none'), t('prefs.usage.unavailable')]
    : null;
  // what a screen reader hears for the account: each window, what is left and when it resets
  const label = status
    ? `${name}: ${status[0]}`
    : [name, ...windows.flatMap((w) => [`${windowLabel(t, w)} ${t('prefs.usage.rail.left', { percent: leftOf(w, limits, now) })}`, resetText(w.resetsAt, now)].filter(Boolean))].join(', ');
  return (
    <div role="group" aria-label={label} className="group/acct grid grid-cols-[16px_auto_minmax(32px,1fr)_auto_auto] items-center gap-x-2 gap-y-1 rounded-control-sm p-1">
      <span className="grid size-4 place-items-center"><Mark p={provider} size={16} /></span>
      <span className="col-span-3 min-w-0 truncate text-ui font-semibold text-fg">{name}</span>
      <span className="flex justify-end">
        {canPace ? (
          <Tooltip label={t(pace ? 'prefs.usage.rail.paceHide' : 'prefs.usage.rail.paceShow')} side="top" always>
            <button
              type="button"
              aria-label={t(pace ? 'prefs.usage.rail.paceHide' : 'prefs.usage.rail.paceShow')}
              aria-pressed={pace}
              onClick={() => togglePace(provider.id)}
              className="grid size-4 place-items-center rounded-full text-muted opacity-0 outline-none transition-opacity duration-[120ms] group-hover/acct:opacity-100 hover:text-fg focus-visible:opacity-100 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
            >
              <Icon icon={pace ? EyeOff : Eye} size={12} />
            </button>
          </Tooltip>
        ) : null}
      </span>
      {status ? (
        <>
          <span aria-hidden />
          <span className="col-span-3 min-w-0 truncate text-ui text-muted">{status[0]}</span>
          <span className="text-end text-ui font-semibold text-fg">{status[1]}</span>
        </>
      ) : rows}
      {limits.extra?.inUse || limits.extra?.usedUsd !== undefined ? (
        <>
          <span aria-hidden />
          <span className="col-span-4 min-w-0 truncate text-ui text-muted">{t('shared.limit.extraUsage')} · {extraUsageText(limits.extra)}</span>
        </>
      ) : null}
    </div>
  );
}

function RailCard({ entries, texts }: { entries: RingEntry[]; texts: AgentText[] }) {
  const t = useT();
  const { key, rect } = useRailCard();
  const providers = useStore((s) => s.providers);
  const said = key?.startsWith('text:') ? texts.find((x) => `text:${x.provider.id}` === key) : undefined;
  const panel = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ top: false, bottom: false });
  const list = key === '+more' ? entries : entries.filter((e) => e.key === key);
  const measure = () => {
    const el = panel.current;
    if (!el) return;
    setFade({ top: el.scrollTop > 1, bottom: el.scrollTop + el.clientHeight < el.scrollHeight - 1 });
  };
  useLayoutEffect(measure, [key, rect]);
  if (said && rect) {
    return createPortal(
      <div
        role="dialog"
        aria-label={agentDisplayName(said.provider, providers)}
        onPointerEnter={cardStay}
        onPointerLeave={cardOut}
        className="glass-popover ab-pop squircle fixed z-[90] flex flex-col gap-1 overflow-y-auto rounded-pop p-3 text-fg [animation:usage-card-in_120ms_ease-out] motion-reduce:[animation:none]"
        style={{ left: rect.right + 8, bottom: window.innerHeight - rect.bottom, width: Math.min(340, window.innerWidth - 16), maxHeight: Math.min(window.innerHeight * 0.6, 420) }}
      >
        <h2 className="text-copy font-semibold">{agentDisplayName(said.provider, providers)}</h2>
        <p className="selectable text-ui whitespace-pre-wrap text-fg-2 [overflow-wrap:anywhere]">{said.text}</p>
      </div>,
      document.body,
    );
  }
  if (!key || !rect || !list.length) return null;
  const width = Math.min(340, window.innerWidth - 16);
  const mask = fade.top && fade.bottom ? 'linear-gradient(transparent, #000 24px, #000 calc(100% - 24px), transparent)' : fade.top ? 'linear-gradient(transparent, #000 24px)' : fade.bottom ? 'linear-gradient(#000 calc(100% - 24px), transparent)' : undefined;
  return createPortal(
    <div
      role="dialog"
      aria-label={t('settings.page.usage')}
      onPointerEnter={cardStay}
      onPointerLeave={cardOut}
      className="glass-popover ab-pop squircle fixed z-[90] flex flex-col gap-2 rounded-pop p-2 text-fg [animation:usage-card-in_120ms_ease-out] motion-reduce:[animation:none]"
      style={{ left: rect.right + 8, bottom: window.innerHeight - rect.bottom, width, maxHeight: Math.min(window.innerHeight * 0.6, 420) }}
    >
      <div className="flex items-center gap-2 ps-1">
        <Icon icon={Gauge} size={16} className="text-fg" />
        <span className="text-copy font-semibold">{t('settings.page.usage')}</span>
      </div>
      <div ref={panel} onScroll={measure} className="flex min-h-0 flex-col gap-2 overflow-y-auto [scrollbar-width:none]" style={mask ? { maskImage: mask } : undefined}>
        {list.flatMap((e) => e.accounts).map((a) => <AccountBlock key={a.provider.id} provider={a.provider} limits={a.limits} />)}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- the column ---------- */

export function UsageRings() {
  const limits = useStore((s) => s.limits);
  const providers = useStore((s) => s.providers);
  const now = useNow(30_000);
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | undefined>(undefined);
  // the room: the rail's free space above (its spacer) and the rings' own
  useEffect(() => {
    const el = box.current;
    const spacer = el?.previousElementSibling as HTMLElement | null;
    if (!el || !spacer) return;
    const measure = () => setHeight(spacer.clientHeight + el.clientHeight - 8);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(spacer);
    return () => ro.disconnect();
  }, []);
  useEffect(() => () => clear(), []);
  const texts = agentTexts(limits, providers);
  const rings = usageRings(limits, providers.filter((p) => !p.usageCommand), now);
  const { shown, hidden } = fitRings(rings, Math.max(1, ringSlots(height) - texts.length));
  const key = useRailCard((s) => s.key);
  const cardEntries = key === '+more' ? hidden : shown;
  return (
    <div ref={box} className="mb-1.5 flex shrink-0 flex-col items-center gap-1.5 empty:mb-0">
      {texts.map((x) => <AgentTextButton key={x.provider.id} p={x.provider} />)}
      {shown.map((r) => <RingButton key={r.key} entry={r} />)}
      {hidden.length ? <MoreButton hidden={hidden} /> : null}
      <RailCard entries={cardEntries} texts={texts} />
    </div>
  );
}

export { usageRing, usageRings };
