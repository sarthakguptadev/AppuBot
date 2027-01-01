import { useMemo, useState, type ReactNode } from 'react';
import {
  buyLabel, buyTerms, compareTable, contactPill, noPlansText, paywallFaqs, paywallGives, paywallHeadline, paywallIncluded, paywallLead, paywallNotes, paywallWorth, phonePaywall,
  pickedPlan, planTrialDays, plansGiveCredits, rowPriceText, trialDaysOf, trialPlansOf, type DetailIcon, type PhonePlan, type PhonePlanLine,
} from '@appubot/chat-core';
import type { CloudAccountView, CloudCatalog, CloudInterval, CloudPlanId } from '@appubot/protocol';
import {
  Bot, Check, CheckCircle2, ChevronDown, Clock, Cloud, Cpu, KeyRound, Laptop, LayoutGrid, Monitor, Moon, Send, Server, Smartphone, Sparkles, Users, Zap, type IconComponent,
} from '../../components/ui/icons';
import { Icon, cn } from '../../components/ui';
import { PRIVACY_URL, TERMS_URL } from '../../lib/links';
import { useT } from '../../lib/i18n';
import { useWebBrainStatus } from '../brain/webBrainStatus';
import type { CurrentPlan, PlanChoice } from '../cloud/Paywall';
import { soldOutText } from '../cloud/names';
import { BotCrew } from '../onboarding/art';
import { Cta } from '../onboarding/ui';
import { ProviderMark } from '../providers/providerLogos';
import { openSupport } from '../support/support';

/*
 * Choose a plan in a phone's browser: the phone app's own plans page (its words, prices and lines are chat-core's
 * `phonePlans.ts`, which both read). The bots, the headline and one line, Monthly | Yearly, the plans as rows with the
 * picked one opened, what a plan gives under them, and the one button with Terms and Privacy pinned at the foot. Someone
 * changing a plan has the same rows: theirs is the one that can't be picked, and the button says what a pick does.
 */

const LINE_ICONS: Record<Exclude<PhonePlanLine['icon'], 'claude'>, IconComponent> = { people: Users, computer: Cpu, bots: Zap, sleep: Moon, credits: Sparkles, own: KeyRound };
const ICONS: Record<Exclude<DetailIcon, 'claude'>, IconComponent> = {
  always: Cloud, screen: Monitor, bots: Bot, clock: Clock, sleep: Cpu, desktop: Monitor, telegram: Send, phone: Smartphone,
  apps: LayoutGrid, check: CheckCircle2, bill: Sparkles, laptop: Laptop, server: Server,
};
const CLAUDE = { id: 'claude-code', name: 'Claude' } as const;

export function PhonePlans({ view, choice, current, title, soldOut, loading, onPick }: {
  view: CloudAccountView; choice: Pick<PlanChoice, 'interval' | 'setInterval'>;
  /** the plan being changed; `title` then names whose it is, in the headline's place */
  current?: CurrentPlan | undefined; title?: string | undefined;
  soldOut?: boolean; loading?: boolean;
  onPick: (plan: PhonePlan, interval: CloudInterval) => void;
}) {
  const t = useT();
  const [picked, pick] = useState<CloudPlanId | null>(null);
  const catalog = view.catalog ?? null;
  const trialDays = current ? 0 : trialDaysOf(catalog, view.signedIn ? (view.account ?? {}) : null);
  const v = phonePaywall(catalog, choice.interval, trialDays, current ? { plan: current.plan, interval: current.interval } : null);
  const plan = pickedPlan(v, picked);
  const days = planTrialDays(v, plan);
  const inCloud = view.brain === true || plansGiveCredits(catalog);
  const email = view.signedIn ? view.account?.email : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-7 pt-1 max-[359px]:px-5 pb-5 [scrollbar-width:none]">
        <div className="mb-[18px] flex justify-center"><BotCrew scale={230 / 356} /></div>
        <h1 id="plans-title" className="text-center font-display text-display font-medium tracking-display text-balance whitespace-pre-line text-fg">{title ?? paywallHeadline()}</h1>
        {current ? null : <p className="mx-auto mt-2.5 max-w-[340px] text-center text-touch text-balance text-fg-2">{paywallLead(v.trialDays, v.trialPrice, inCloud)}</p>}
        <div className="mt-[18px] flex flex-col gap-2">
          {v.intervals.length ? <Intervals value={v.interval} options={v.intervals} onChange={choice.setInterval} /> : null}
          <div role="radiogroup" aria-label={t('billing.choosePlan')} className="flex flex-col gap-2">
            {v.plans.map((p) => <PlanRow key={p.id} plan={p} on={p.id === plan?.id} onPick={() => pick(p.id)} />)}
          </div>
          {v.plans.length ? (current ? null : <Contact />) : <p className="py-7 text-center text-copy text-muted">{catalog ? noPlansText() : t('billing.plansOffline')}</p>}
          {soldOut && !current ? <p className="text-center text-copy text-fg-2">{soldOutText()}</p> : null}
        </div>
        {email ? <p className="mt-3 truncate text-center text-ui text-muted">{t('shared.plans.signedInAs', { email })}</p> : null}
        {current ? null : <Details catalog={catalog} interval={v.interval} picked={plan?.id ?? null} onPick={pick} trialDays={v.trialDays} trialPrice={v.trialPrice} inCloud={inCloud} />}
      </div>
      <div className="phone-plans-foot flex shrink-0 flex-col items-center px-6 pt-2">
        <div className="w-full [&>button]:h-[54px] [&>button]:w-full [&>button]:text-touch [&>button]:font-semibold">
          <Cta
            title={plan?.change?.label ?? buyLabel(plan, days, v.trialPrice)}
            loading={!!loading}
            disabled={!plan || !!plan.change?.disabled || (!!soldOut && !current)}
            onClick={() => { if (plan) onPick(plan, v.interval); }}
          />
        </div>
        {plan && !current ? <p className="mt-2.5 text-center text-ui text-muted">{buyTerms(plan, days, v.trialPrice)}</p> : null}
        <div className="mt-1.5 flex gap-[18px] text-ui text-muted">
          <FootLink href={TERMS_URL}>{t('onboarding.terms')}</FootLink>
          <FootLink href={PRIVACY_URL}>{t('onboarding.privacy')}</FootLink>
        </div>
      </div>
    </div>
  );
}

const FootLink = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noreferrer" className="relative underline after:absolute after:-inset-2">{children}</a>;

/** Monthly | Yearly, each as wide as its words ask, the one chosen on a raised chip */
function Intervals({ value, options, onChange }: { value: CloudInterval; options: ReturnType<typeof phonePaywall>['intervals']; onChange: (i: CloudInterval) => void }) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t('cloud.paywall.billing')} className="flex rounded-full bg-surface-2 p-[3px]">
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
          className={cn('flex min-h-9 flex-auto flex-wrap content-center items-center justify-center gap-x-[7px] rounded-full px-2 py-1 text-copy font-medium outline-none focus-visible:underline', o.value === value ? 'bg-white text-fg shadow-[0_1px_3px_rgba(0,0,0,.1)] dark:bg-white/[.11] dark:shadow-none' : 'text-muted')}
        >
          <span className="whitespace-nowrap">{o.label}</span>
          {o.badge ? <span className="rounded-full bg-accent-soft px-1.5 whitespace-nowrap text-note leading-5 font-semibold text-accent">{o.badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

/** A plan as a row: its name and price, and while picked what it gives. */
function PlanRow({ plan, on, onPick }: { plan: PhonePlan; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button" role="radio" aria-checked={on} aria-label={`${plan.name}, ${rowPriceText(plan)}${plan.badge ? `, ${plan.badge}` : ''}`} onClick={onPick}
      className={cn('squircle flex w-full flex-col gap-2 rounded-[16px] bg-surface px-4 py-3 text-start outline-none focus-visible:underline', on ? 'shadow-[inset_0_0_0_1.5px_var(--ab-fg)]' : 'shadow-[inset_0_0_0_1px_var(--ab-hairline)]')}
    >
      <span className="flex w-full items-center gap-3">
        <span aria-hidden className={cn('grid size-[22px] shrink-0 place-items-center rounded-full', on ? 'bg-fg text-bg' : 'shadow-[inset_0_0_0_1.5px_var(--ab-muted)]')}>{on ? <Icon icon={Check} size={14} strokeWidth={2.4} /> : null}</span>
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-touch font-semibold text-fg">{plan.name}</span>
          {plan.badge ? <span className="rounded-full bg-accent-soft px-2 text-note leading-[21px] font-medium whitespace-nowrap text-accent">{plan.badge}</span> : null}
        </span>
        {plan.trial ? (
          <span className="max-w-[62%] shrink text-end text-copy text-muted">
            <span className="text-touch font-semibold text-fg">{plan.trial.cost}</span> {plan.trial.before}<span className="font-semibold text-fg">{plan.trial.then}</span>{plan.trial.after}
          </span>
        ) : (
          <span className="flex shrink-0 items-baseline gap-[5px] text-copy text-muted">
            {plan.struck ? <span className="line-through">{plan.struck}</span> : null}
            <span className="text-touch font-semibold text-fg">{plan.price}</span>
            <span>{plan.per}</span>
          </span>
        )}
      </span>
      {on ? (
        <span className="flex flex-col gap-[7px] ps-[34px] pb-0.5">
          {plan.note ? <span className="text-copy text-muted">{plan.note}</span> : null}
          {plan.stat ? (
            <span className="flex flex-col">
              <span className="text-display font-semibold tracking-[-.5px] text-fg">{plan.stat}</span>
              {plan.statSub ? <span className="text-copy text-muted">{plan.statSub}</span> : null}
            </span>
          ) : null}
          {plan.after ? <span className="text-copy font-medium text-fg">{plan.after}</span> : null}
          {plan.lines.map((l) => (
            <span key={l.icon + l.text} className="flex items-center gap-[9px] text-copy text-fg-2">
              <span className="grid w-[18px] shrink-0 place-items-center text-muted">{l.icon === 'claude' ? <ProviderMark provider={CLAUDE} size={15} /> : <Icon icon={LINE_ICONS[l.icon]} size={16} />}</span>
              <span className="min-w-0">{l.text}</span>
            </span>
          ))}
        </span>
      ) : null}
    </button>
  );
}

/** More people than any plan takes, or a server of one's own, is a conversation (the support chat). */
function Contact() {
  const p = contactPill();
  return (
    <div className="mt-0.5 flex items-center gap-2.5 rounded-[21px] bg-surface-2 py-[5px] ps-4 pe-[5px]">
      <span className="min-w-0 flex-1 text-copy text-muted">{p.text}</span>
      <button type="button" onClick={() => openSupport()} className="h-8 shrink-0 rounded-full bg-bg px-3.5 text-copy font-medium text-fg shadow-[inset_0_0_0_1px_var(--ab-hairline)] outline-none focus-visible:underline">{p.button}</button>
    </div>
  );
}

/** An icon on a soft accent tile (Claude's own mark for what is included of it). */
function Tile({ icon, size = 36 }: { icon: DetailIcon; size?: number }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-accent-soft text-accent" style={{ width: size, height: size }}>
      {icon === 'claude' ? <ProviderMark provider={CLAUDE} size={Math.round(size * 0.5)} /> : <Icon icon={ICONS[icon]} size={Math.round(size * 0.53)} />}
    </span>
  );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => <section className="flex flex-col gap-3"><h2 className="text-title font-semibold text-fg">{title}</h2>{children}</section>;
const CARD = 'squircle overflow-hidden rounded-[20px] bg-surface shadow-[inset_0_0_0_1px_var(--ab-hairline)]';

/** Under the plans: what one gives, side by side, what every plan includes, what one is worth, the questions and the small print. */
function Details({ catalog, interval, picked, onPick, trialDays, trialPrice, inCloud }: {
  catalog: CloudCatalog | null; interval: CloudInterval; picked: CloudPlanId | null; onPick: (id: CloudPlanId) => void; trialDays: number; trialPrice?: string | undefined; inCloud: boolean;
}) {
  const t = useT();
  const credits = plansGiveCredits(catalog);
  const reach = useWebBrainStatus((s) => s.status?.reach === 'plan');
  const some = trialPlansOf(catalog);
  return (
    <div className="mt-[34px] flex flex-col gap-[30px] pb-2">
      <Block title={t('shared.plans.details.gives')}>
        <ul className="flex flex-col gap-3.5">
          {paywallGives(credits).map((g) => (
            <li key={g.icon} className="flex items-start gap-3.5">
              <Tile icon={g.icon} size={42} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 pt-px"><span className="text-touch font-semibold text-fg">{g.title}</span><span className="text-lead text-fg-2">{g.line}</span></span>
            </li>
          ))}
        </ul>
      </Block>
      <Compare catalog={catalog} interval={interval} picked={picked} onPick={onPick} />
      <Block title={t('shared.plans.details.included')}>
        <ul className={cn(CARD, 'flex flex-col gap-[13px] p-4')}>
          {paywallIncluded(inCloud, reach).map((it) => (
            <li key={it.text} className="flex items-center gap-3 text-lead text-fg"><Icon icon={it.icon === 'claude' ? Sparkles : ICONS[it.icon]} size={18} className="shrink-0 text-accent" /><span className="min-w-0">{it.text}</span></li>
          ))}
        </ul>
      </Block>
      <Block title={t('shared.plans.details.worth')}>
        <div className="flex flex-col gap-2.5">
          {paywallWorth(catalog).map((w) => (
            <div key={w.icon} className={cn(CARD, 'flex flex-col gap-2.5 p-4')}><Tile icon={w.icon} /><h3 className="text-touch font-semibold text-fg">{w.title}</h3><p className="text-lead text-fg-2">{w.body}</p></div>
          ))}
        </div>
      </Block>
      <Block title={t('shared.plans.details.faq')}>
        <div className={CARD}>{paywallFaqs(trialDays, trialPrice, some, credits).map((f, i) => <Question key={f.q} q={f.q} a={f.a} first={!i} />)}</div>
      </Block>
      <div className="flex flex-col gap-1.5 text-center text-ui text-muted">{paywallNotes(trialDays, trialPrice, some, credits).map((n) => <p key={n}>{n}</p>)}</div>
    </div>
  );
}

/** The plans side by side: the picked one's column tinted, a tap on a column picks it. */
function Compare({ catalog, interval, picked, onPick }: { catalog: CloudCatalog | null; interval: CloudInterval; picked: CloudPlanId | null; onPick: (id: CloudPlanId) => void }) {
  const t = useT();
  const table = useMemo(() => compareTable(catalog, interval), [catalog, interval]);
  if (!table.columns.length) return null;
  return (
    <Block title={t('shared.plans.details.compare')}>
      <div className={cn(CARD, 'flex p-1.5')}>
        <div aria-hidden className="min-w-0 flex-[1.55] ps-2.5">
          <div className="h-[42px]" />
          {table.rows.map((r) => <div key={r.label} className="flex h-10 items-center text-ui text-muted shadow-[inset_0_1px_0_var(--ab-hairline)]"><span className="line-clamp-2 hyphens-auto [overflow-wrap:anywhere]">{r.label}</span></div>)}
        </div>
        {table.columns.map((col, i) => {
          const on = col.id === picked;
          return (
            <button
              key={col.id} type="button" aria-pressed={on} aria-label={`${col.name}: ${table.rows.map((r) => `${r.label} ${r.values[i]}`).join(', ')}`} onClick={() => onPick(col.id)}
              className={cn('squircle min-w-0 flex-1 rounded-[14px] text-copy outline-none focus-visible:underline', on && 'bg-accent-soft')}
            >
              <span className={cn('flex h-[42px] items-center justify-center font-semibold', on ? 'text-accent' : 'text-fg')}>{col.name}</span>
              {table.rows.map((r) => <span key={r.label} className={cn('flex h-10 items-center justify-center px-0.5 whitespace-nowrap', on ? 'font-semibold text-fg' : 'font-medium text-fg-2 shadow-[inset_0_1px_0_var(--ab-hairline)]')}>{r.values[i]}</span>)}
            </button>
          );
        })}
      </div>
    </Block>
  );
}

function Question({ q, a, first }: { q: string; a: string; first: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn(!first && 'shadow-[inset_0_1px_0_var(--ab-hairline)]')}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3.5 text-start text-lead font-medium text-fg outline-none focus-visible:underline">
        <span className="min-w-0 flex-1">{q}</span><Icon icon={ChevronDown} size={18} className={cn('shrink-0 text-muted', open && 'rotate-180')} />
      </button>
      {open ? <p className="-mt-1.5 px-4 pb-3.5 text-copy text-fg-2">{a}</p> : null}
    </div>
  );
}
