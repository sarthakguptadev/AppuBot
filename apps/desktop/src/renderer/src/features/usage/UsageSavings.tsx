import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { intlLocale } from '@appubot/chat-core';
import type { UsageSummary } from '@appubot/protocol';
import { ChevronDown, ChevronUp, ChevronsUpDown } from '../../components/ui/icons';
import { Button, Icon, Menu, ROW_HOVER, ROW_ON, ROW_PRESS, cn } from '../../components/ui';
import { activeComputer } from '../../lib/gateway';
import { tn, useT } from '../../lib/i18n';
import { ProviderLogo } from '../providers/providerLogos';
import { formatCost } from './usageView';
import {
  API_KEY, PLAN_AGENTS, loadFolded, loadPicks, pickedTier, planPrice, saveFolded, savePicks, savingsOf, type PlanPicks, type Savings, type SavingsAgent,
} from './savingsModel';

/*
 * The savings band at the top of the Usage report: what the subscriptions saved against API prices over the range, at
 * what pace a year, what each $1 of plan bought, when the plans had paid for themselves, the two prices as bars, and
 * each agent's plan to pick. Folds to one row.
 */

const LABEL = 'text-ui text-muted';
const TITLE = 'text-ui font-semibold uppercase tracking-[0.08em] text-muted';

const dollars = (n: number, locale?: string) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(Math.round(n));

function useCalm(): boolean {
  const query = '(prefers-reduced-motion: reduce)';
  const [calm, setCalm] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const mq = matchMedia(query);
    const on = () => setCalm(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return calm;
}

/** a number counting up to `value` from the last one shown, easing out sharply over `ms` (at once when calm) */
function useCountUp(value: number, calm: boolean, ms = 1400): number {
  const [shown, setShown] = useState(calm ? value : 0);
  const last = useRef(shown);
  useEffect(() => {
    if (calm || typeof requestAnimationFrame !== 'function') { last.current = value; setShown(value); return; }
    const from = last.current;
    const start = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const v = from + (value - from) * (p >= 1 ? 1 : 1 - 2 ** (-10 * p));
      last.current = v;
      setShown(v);
      if (p < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [value, calm, ms]);
  return shown;
}

export function SavingsBand({ data, names, colors }: { data: UsageSummary; names: Map<string, string>; colors: Map<string, string> }) {
  const t = useT();
  const computer = activeComputer();
  const [picks, setPicks] = useState<{ computer: string; picks: PlanPicks }>(() => ({ computer, picks: loadPicks(computer) }));
  const current = picks.computer === computer ? picks.picks : loadPicks(computer);
  const savings = useMemo(() => savingsOf(data, current), [data, current]);
  const [folded, setFolded] = useState(loadFolded);
  const toggled = useRef(false);
  const foldButton = useRef<HTMLButtonElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!toggled.current) return;
    (folded ? openButton : foldButton).current?.focus({ preventScroll: true });
  }, [folded]);
  if (!savings) return null;
  const fold = (next: boolean) => { toggled.current = true; saveFolded(next); setFolded(next); };
  const pick = (key: string, id: string) => {
    const next = { ...current, [key]: id };
    savePicks(computer, next);
    setPicks({ computer, picks: next });
  };
  const name = (key: string) => names.get(key) ?? key;
  const saved = savings.saved > 0;
  const title = saved ? tn('prefs.usage.savings.title', savings.days) : t('prefs.usage.savings.yourPlans');
  if (folded) {
    return (
      <button
        ref={openButton}
        type="button"
        aria-expanded={false}
        aria-label={t('prefs.usage.savings.show')}
        onClick={() => fold(false)}
        className="squircle flex min-h-[60px] w-full items-center gap-4 rounded-[20px] border border-border-subtle bg-surface px-8 py-4 text-start outline-none transition-colors hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,var(--ab-surface))] active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,var(--ab-surface))] focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <span className={TITLE}>{title}</span>
        {saved ? <span className="text-title font-semibold tabular-nums text-[var(--usage-saved)]">{formatCost(savings.saved, intlLocale())}</span> : null}
        <Icon icon={ChevronDown} size={16} className="ms-auto text-muted" />
      </button>
    );
  }
  const single = savings.agents.length === 1 ? savings.agents[0]! : undefined;
  return (
    <section
      aria-label={title}
      data-saved={saved || undefined}
      className="usage-savings squircle relative flex flex-col gap-8 overflow-hidden rounded-[20px] border border-border-subtle bg-surface p-8 @max-[480px]:p-6"
    >
      <Button
        ref={foldButton}
        size="icon-xs"
        variant="ghost"
        icon={ChevronUp}
        aria-expanded
        aria-label={t('prefs.usage.savings.hide')}
        className="absolute top-6 end-6 z-[1] rounded-full"
        onClick={() => fold(true)}
      />
      {saved ? (
        <>
          <Hero savings={savings} title={title} single={single && savings.counted.length === 1 ? single : undefined} name={name} picks={current} onPick={pick} />
          <Bars savings={savings} colors={colors} />
          {savings.agents.length > 1 ? <Cards savings={savings} name={name} picks={current} onPick={pick} /> : null}
        </>
      ) : (
        <>
          <h2 className={cn(TITLE, 'pe-10')}>{title}</h2>
          <Cards savings={savings} name={name} picks={current} onPick={pick} />
        </>
      )}
    </section>
  );
}

function Hero({ savings, title, single, name, picks, onPick }: {
  savings: Savings; title: string; single: SavingsAgent | undefined; name: (key: string) => string; picks: PlanPicks; onPick: (key: string, id: string) => void;
}) {
  const t = useT();
  const locale = intlLocale();
  const calm = useCalm();
  const amount = useCountUp(savings.saved, calm);
  const year = useCountUp(savings.perYear, calm);
  const multiple = savings.valuePerDollar;
  return (
    <div className="relative z-[1] grid grid-cols-1 gap-8 @min-[850px]:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <h2 className={cn(TITLE, 'pe-10')}>{title}</h2>
        <div className="mt-4 text-[clamp(56px,9.4cqw,104px)] leading-none font-bold tracking-[-0.05em] tabular-nums text-[var(--usage-saved)]">
          <span aria-hidden>{formatCost(amount, locale)}</span>
          <span className="sr-only">{formatCost(savings.saved, locale)}</span>
        </div>
        <p className="mt-4 text-[18px] text-fg tabular-nums">
          <span aria-hidden>{t('prefs.usage.savings.perYear', { amount: dollars(year, locale) })}</span>
          <span className="sr-only">{t('prefs.usage.savings.perYear', { amount: dollars(savings.perYear, locale) })}</span>
        </p>
        {single ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <AgentName id={single.key} name={name(single.key)} />
            <div className="w-60 max-w-full"><PlanSelect agentKey={single.key} name={name(single.key)} picks={picks} onPick={onPick} /></div>
          </div>
        ) : null}
      </div>
      <dl className="grid min-w-0 grid-cols-[auto_auto] content-start gap-x-8 gap-y-3 pt-8 @max-[849px]:pt-0 @min-[850px]:justify-end">
        {multiple !== undefined ? (
          <div className="col-span-2 flex flex-col items-end @max-[849px]:items-start">
            <dt className={LABEL}>{t('prefs.usage.savings.perDollar')}</dt>
            <dd className="usage-pop-late mt-2 text-[64px] leading-none font-bold tracking-[-0.04em] tabular-nums text-[var(--usage-saved)]">
              {t('prefs.usage.savings.multiple', { x: new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(multiple) })}
            </dd>
          </div>
        ) : null}
        <div className="min-w-0">
          <dt className={LABEL}>{t('prefs.usage.savings.paidOff')}</dt>
          <dd className="mt-1 text-title font-semibold tabular-nums text-fg">
            {savings.paidOff
              ? t('prefs.usage.savings.paidOn', { date: new Date(savings.paidOff.at).toLocaleDateString(locale, { month: 'short', day: 'numeric' }), day: savings.paidOff.day })
              : t('prefs.usage.savings.notYet')}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className={LABEL}>{t('prefs.usage.savings.perDay')}</dt>
          <dd className="mt-1 text-title font-semibold tabular-nums text-fg">{formatCost(savings.perDay, locale)}</dd>
        </div>
      </dl>
    </div>
  );
}

/** what the use cost at API prices, then what the plans cost and the part saved, on one scale */
function Bars({ savings, colors }: { savings: Savings; colors: Map<string, string> }) {
  const t = useT();
  const locale = intlLocale();
  const scale = Math.max(savings.apiUsd, savings.planUsd) || 1;
  const pct = (n: number) => `${(n / scale) * 100}%`;
  return (
    <div className="relative z-[1] flex flex-col gap-3">
      <BarRow label={t('prefs.usage.savings.apiPrice')} value={formatCost(savings.apiUsd, locale)}>
        {savings.counted.map((a) => (
          <span key={a.key} className="h-full shrink-0 rounded-[6px] transition-[width] duration-300" style={{ width: pct(a.apiUsd), background: colors.get(a.key) }} />
        ))}
      </BarRow>
      <BarRow label={t('prefs.usage.savings.yourPlans')} value={formatCost(savings.planUsd, locale)} late>
        <span className="h-full shrink-0 rounded-[6px] bg-[var(--usage-plan)] transition-[width] duration-300" style={{ width: pct(savings.planUsd) }} />
        <span className="usage-saved-part grid h-full min-w-0 shrink-0 place-items-center overflow-hidden rounded-[6px] transition-[width] duration-300" style={{ width: pct(savings.saved) }}>
          <span className="usage-pop max-w-full min-w-0 truncate px-2 text-[14px] font-bold tabular-nums text-[var(--usage-saved)]">{t('prefs.usage.savings.savedPart', { amount: formatCost(savings.saved, locale) })}</span>
        </span>
      </BarRow>
    </div>
  );
}

function BarRow({ label, value, late, children }: { label: string; value: string; late?: boolean; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[96px_minmax(0,1fr)_96px] items-center gap-4 @max-[480px]:grid-cols-[minmax(0,1fr)_auto] @max-[480px]:gap-y-2">
      <span className="truncate text-copy text-fg-2">{label}</span>
      <div className={cn('usage-grow flex h-10 min-w-0 gap-[2px] @max-[480px]:col-span-2 @max-[480px]:row-start-2', late && 'usage-grow-late')}>{children}</div>
      <span className="text-end text-title font-semibold tabular-nums text-fg @max-[480px]:col-start-2 @max-[480px]:row-start-1">{value}</span>
    </div>
  );
}

function Cards({ savings, name, picks, onPick }: { savings: Savings; name: (key: string) => string; picks: PlanPicks; onPick: (key: string, id: string) => void }) {
  const t = useT();
  const locale = intlLocale();
  return (
    <ul className="relative z-[1] grid grid-cols-[repeat(auto-fit,minmax(224px,1fr))] gap-3">
      {savings.agents.map((a) => {
        const own = a.apiUsd - a.planUsd;
        return (
          <li key={a.key} className="squircle flex min-w-0 flex-col gap-3 rounded-[12px] border border-border-subtle bg-bg p-4">
            <div className="flex min-w-0 items-center gap-2">
              <AgentName id={a.key} name={name(a.key)} />
              {!a.tier
                ? <span className={cn(LABEL, 'ms-auto shrink-0')}>{t('prefs.usage.savings.notCounted')}</span>
                : own > 0 ? <span className="ms-auto shrink-0 text-title font-semibold tabular-nums text-[var(--usage-saved)]">+{formatCost(own, locale)}</span> : null}
            </div>
            <PlanSelect agentKey={a.key} name={name(a.key)} picks={picks} onPick={onPick} />
            <div className={cn(LABEL, 'flex items-center justify-between gap-2 tabular-nums')}>
              <span>{t('prefs.usage.savings.api', { amount: formatCost(a.apiUsd, locale) })}</span>
              {a.tier ? <span>{t('prefs.usage.savings.plan', { amount: formatCost(a.planUsd, locale) })}</span> : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function AgentName({ id, name }: { id: string; name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2 text-title font-semibold text-fg">
      <span className="grid size-4 shrink-0 place-items-center"><ProviderLogo id={id} size={16} /></span>
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

function PlanSelect({ agentKey, name, picks, onPick }: { agentKey: string; name: string; picks: PlanPicks; onPick: (key: string, id: string) => void }) {
  const t = useT();
  const agent = PLAN_AGENTS.find((p) => p.key === agentKey)!;
  const value = pickedTier(agent, picks)?.id ?? API_KEY;
  const options = [...agent.tiers.map((x) => ({ id: x.id, label: t('prefs.usage.savings.tier', { name: x.name, price: planPrice(x.usd) }) })), { id: API_KEY, label: t('prefs.usage.savings.apiKey') }];
  return (
    <Menu
      align="start"
      matchWidth
      label={t('prefs.usage.savings.planOf', { name })}
      anchorClassName="flex w-full min-w-0"
      items={options.map((o) => ({ label: o.label, current: o.id === value, checked: o.id === value, radio: true, onSelect: () => { if (o.id !== value) onPick(agentKey, o.id); } }))}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label={t('prefs.usage.savings.planOf', { name })}
          className={cn('flex h-8 w-full min-w-0 items-center gap-2 rounded-[8px] border border-border-subtle ps-3 pe-2 text-start text-ui text-fg outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent/40', ROW_HOVER, ROW_PRESS, p['aria-expanded'] && ROW_ON)}
        >
          <span className="min-w-0 flex-1 truncate">{options.find((o) => o.id === value)?.label}</span>
          <Icon icon={ChevronsUpDown} size={14} className="shrink-0 text-muted" />
        </button>
      )}
    />
  );
}
