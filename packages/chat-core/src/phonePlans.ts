/**
 * Choose a plan on a phone, the pure parts: what the phone app's plans page and the web app's in a phone's browser both
 * show. The plans, prices, badges and lines are the paywall's (`paywallView`, what the site and the desktop show), laid
 * out for a phone: the personal plans as rows to pick from (each with the people it takes), the picked one opened to its
 * key lines, one button under them. Then what the page says under its plans: what a plan gives, the plans side by side,
 * what every plan includes, what one is worth and the questions people ask before paying. The numbers come from the
 * backend's catalog; the sentences follow the site's pricing page, reworded where a plan is bought here. Change them
 * together.
 */
import type { BrainStatus, CloudCatalog, CloudInterval, CloudPlanId } from '@appubot/protocol';
import { CLOUD_PLAN_SEATS, cloudCreditIncludedUsd } from '@appubot/protocol';
import { brainDaysLeft } from './brainUsage';
import { cloudText, planStorageGb } from './cloud';
import { cloudOnboarding } from './cloudPromo';
import { joinList } from './format';
import { t, tn } from './i18n';
import {
  AI_TIMES, RETIRED_PLANS, creditBonusNote, paywallIntervalLabel, paywallView, planBotsAtOnce, planHasTrial, startFor, trialCtaYour, trialFree,
  trialName, trialNote, trialPlanNames, trialPriceOf, trialPriceText, trialThen, type PlanGroup, type TrialPriceLine,
} from './paywall';

export interface PhonePlan {
  id: CloudPlanId;
  name: string;
  /** "$49" */
  price: string;
  /** "/ month" */
  per: string;
  /** yearly: twelve months at the monthly price, struck through ('' otherwise) */
  struck: string;
  /** yearly: what it comes to a month, "$40.83 a month, billed yearly" ('' on monthly: the price says it) */
  note: string;
  /** "Most popular" */
  badge?: string;
  /** that trial costs something: the row's price is this line instead ("$1 for 3 days, then $19/mo"; `trialPriceLine`) */
  trial?: TrialPriceLine;
  /** the shared card's big figure: how much AI it gives next to Starter ("2.5×") */
  stat?: string;
  /** what it is of, under it: "Usage Credits" */
  statSub?: string;
  /** "Everything in Starter, and:" */
  after?: string;
  /** what the picked plan opens to: its computer, how many bots work at once, how it sleeps, the included Claude, your own AI plan */
  lines: PhonePlanLine[];
  /**
   * Another plan for a computer that has one (`phonePaywall`'s `current`): what picking this row does, as the button
   * says it ("Upgrade to Pro", "Switch to yearly"; "Your plan" on the one it runs on, which can't be picked).
   */
  change?: { label: string; disabled: boolean };
}

/** One line of an opened plan: `claude` is drawn with Claude's own mark; `credits` says what Usage Credits pay for; `own` is the AI plan you already have. */
export type PhonePlanLineIcon = 'people' | 'computer' | 'bots' | 'sleep' | 'claude' | 'credits' | 'own';
export interface PhonePlanLine { icon: PhonePlanLineIcon; text: string }

export interface PhonePaywall {
  interval: CloudInterval;
  /** the Monthly | Yearly switch (only the intervals on sale; one or none: no switch); Yearly carries "2 months free" */
  intervals: Array<{ value: CloudInterval; label: string; badge?: string }>;
  plans: PhonePlan[];
  /** the plan picked before the person picks one: the popular one, else the first */
  preferred: CloudPlanId | null;
  /** the free trial a plan bought here starts with, in days (0: none: this person has had a plan, or none is offered) */
  trialDays: number;
  /** what those days cost, as the catalog says it ("$1"); absent while they are free */
  trialPrice?: string;
  /** the plans whose first plan starts with that trial (the catalog's `trialPlans`: Starter and Pro); none while `trialDays` is 0 */
  trialPlans: CloudPlanId[];
}

/** the days of trial a first plan on this row starts with: the paywall's, on a plan that has it (0 on Ultra) */
export const planTrialDays = (p: Pick<PhonePaywall, 'trialDays' | 'trialPlans'>, plan: Pick<PhonePlan, 'id'> | null): number => (plan && p.trialPlans.includes(plan.id) ? p.trialDays : 0);

/**
 * The shared card's rows as an opened plan's lines: how many people it takes, the computer on one line (memory, vCPU, storage), the bots at
 * once, how it sleeps (on the first plan, as the card), the included Claude, then the AI plan you already have.
 */
function planLines(groups: readonly PlanGroup[]): PhonePlanLine[] {
  const rows = groups.flatMap((g) => g.rows);
  const of = (icon: PlanGroup['rows'][number]['icon']) => rows.filter((r) => r.icon === icon).map((r) => r.text);
  const computer = [...of('chip'), ...of('storage')].join(' · ');
  return [
    ...of('users').map((text) => ({ icon: 'people' as const, text })),
    ...(computer ? [{ icon: 'computer' as const, text: computer }] : []),
    ...of('bolt').map((text) => ({ icon: 'bots' as const, text })),
    ...of('moonSleep').map((text) => ({ icon: 'sleep' as const, text })),
    ...of('sparkle').map((text) => ({ icon: 'credits' as const, text })),
    ...of('claude').map((text) => ({ icon: 'claude' as const, text })),
    ...of('key').map((text) => ({ icon: 'own' as const, text })),
  ];
}

/**
 * `trialDays`: the free trial this person's first plan starts with (`trialDaysOf`). `current`: the plan a
 * computer runs on, when the rows are another plan for it (never a trial; each row says what picking it does).
 */
export function phonePaywall(catalog: CloudCatalog | null | undefined, interval: CloudInterval, trialDays = 0, current?: { plan: CloudPlanId; interval: CloudInterval } | null): PhonePaywall {
  const days = !current && trialDays > 0 ? Math.round(trialDays) : 0;
  const cost = days ? trialPriceOf(catalog) : undefined;
  const v = paywallView(catalog, { mode: 'personal', kind: 'personal', interval, members: 1, ...(current ? { current } : { trialDays: days, ...(cost ? { trialPrice: cost } : {}) }) });
  const plans = v.cells.map((c): PhonePlan => ({
    id: c.id, name: c.name, price: c.price, per: c.per, struck: c.struck, note: v.interval === 'yearly' ? c.sub : '',
    ...(c.badge ? { badge: c.badge.text } : {}),
    ...(c.trial ? { trial: c.trial } : {}),
    ...(c.stat ? { stat: c.stat } : {}),
    ...(c.statSub ? { statSub: c.statSub } : {}),
    ...(c.after ? { after: c.after } : {}),
    lines: planLines(c.groups),
    ...(current ? { change: { label: c.button.label, disabled: c.button.disabled } } : {}),
  }));
  return {
    interval: v.interval,
    intervals: v.intervals.length > 1
      ? v.intervals.map((value) => ({ value, label: paywallIntervalLabel(value), ...(value === 'yearly' ? { badge: cloudText('yearlySaving') } : {}) }))
      : [],
    plans,
    preferred: (v.cells.find((c) => c.highlight) ?? v.cells[0])?.id ?? null,
    trialDays: v.trialDays,
    ...(v.trialPrice ? { trialPrice: v.trialPrice } : {}),
    trialPlans: v.trialDays ? v.cells.filter((c) => planHasTrial(catalog, c.id)).map((c) => c.id) : [],
  };
}

/** The plan shown as picked: the person's pick while it is still on sale, else the preferred one. */
export function pickedPlan(p: PhonePaywall, picked: CloudPlanId | null): PhonePlan | null {
  return p.plans.find((x) => x.id === picked) ?? p.plans.find((x) => x.id === p.preferred) ?? null;
}

export const noPlansText = (): string => t('shared.plans.buy.noPlans');

/**
 * The button: "Start for $1" on a plan whose first plan starts with a trial that costs that ("Start your 3-day free
 * trial" where it's free), else "Get Ultra". `trialDays`: this plan's own (`planTrialDays`).
 */
export const buyLabel = (plan: PhonePlan | null, trialDays = 0, trialPrice?: string): string => (!plan ? t('shared.plans.buy.none') : plan.trial ? startFor(plan.trial.cost) : trialDays > 0 ? trialCtaYour(trialDays, trialPrice) : t('shared.plans.buy.plan', { name: plan.name }));
/** what a screen reader hears of a row's price: "$1 for 3 days, then $19/mo" on a trial plan, else "$109 / month" */
export const rowPriceText = (plan: PhonePlan): string => (plan.trial ? trialPriceText(plan.trial) : `${plan.price} ${plan.per}`);
/** Under the button: "3 days free, then $49 / month. Cancel anytime." ("3 days for $1, then …") / "$49 / month. Cancel anytime." */
export const buyTerms = (plan: PhonePlan | null, trialDays = 0, trialPrice?: string): string => (!plan ? '' : t('shared.plans.buy.terms', { terms: trialDays > 0 ? trialThen(trialDays, plan.price, plan.per, trialPrice) : `${plan.price} ${plan.per}` }).replace('..', '.'));

/** A list whose items are read when used (so they follow the interface's language), the same list every time. */
function live<T>(items: ReadonlyArray<() => T>): readonly T[] {
  const list: T[] = [];
  items.forEach((get, i) => Object.defineProperty(list, i, { get, enumerable: true, configurable: true }));
  return list;
}

/** The headline (the desktop's own pitch for the cloud computer, broken where a phone's width would orphan "24/7") and the line under it. */
export const paywallHeadline = (): string => cloudOnboarding().title.replace(' working', '\nworking');
/**
 * the line under the headline: with a trial on offer it leads with it (`trialPrice`: what its days cost, "$1"; absent
 * while free). `brain`: the account's bots live in AppuBot Cloud, so what is sold is bots that keep working in the
 * cloud, with a computer when they need one, not a computer of their own
 */
export const paywallLead = (trialDays = 0, trialPrice?: string, brain = false): string => {
  const k = brain ? 'shared.plans.lead.brain' : 'shared.plans.lead';
  return trialDays <= 0 ? t(k) : trialPrice ? t(`${k}.trialPaid`, { days: trialDays, price: trialPrice }) : t(`${k}.trialFree`, { days: trialDays });
};

export type DetailIcon = 'always' | 'screen' | 'claude' | 'bots' | 'clock' | 'sleep' | 'desktop' | 'telegram' | 'phone' | 'apps' | 'check' | 'bill' | 'laptop' | 'server';

/** What a cloud computer gives, in three points. */
export const PAYWALL_GIVES: ReadonlyArray<{ icon: DetailIcon; title: string; line: string }> = (['always', 'screen', 'claude'] as const).map((icon) => ({
  icon,
  get title() { return t(`shared.plans.gives.${icon}`); },
  get line() { return t(`shared.plans.gives.${icon}.line`); },
}));
/** `credits` (`plansGiveCredits`): the plans give Usage Credits, and no Claude of their own. */
export const paywallGives = (credits = false): typeof PAYWALL_GIVES => (credits ? PAYWALL_GIVES.filter((g) => g.icon !== 'claude') : PAYWALL_GIVES);

/** What every paid plan has (the site's `CLOUD_INCLUDED`). */
export const PAYWALL_INCLUDED: ReadonlyArray<{ icon: DetailIcon; text: string }> = (['bots', 'clock', 'sleep', 'desktop', 'telegram', 'phone', 'server', 'apps', 'check'] as const).map((icon) => ({
  icon,
  get text() { return icon === 'server' ? t('shared.server.own') : t(`shared.plans.included.${icon}`); },
}));
const REACH_INCLUDED: { icon: DetailIcon; text: string } = { icon: 'laptop', get text() { return t('shared.plans.included.reach'); } };
/**
 * On the cloud brain there is no computer kept awake or put to sleep: that line goes. `reach`: the backend says this
 * person's own computer comes with a plan here, which takes the place of the line about the phone, the web and chat apps.
 */
export const paywallIncluded = (brain = false, reach = false): ReadonlyArray<{ icon: DetailIcon; text: string }> => PAYWALL_INCLUDED
  .filter((it) => !brain || it.icon !== 'sleep').map((it) => (reach && it.icon === 'phone' ? REACH_INCLUDED : it));

export interface CompareRow {
  label: string;
  /** one per plan, in the columns' order */
  values: string[];
}
export interface CompareTable { columns: Array<{ id: CloudPlanId; name: string }>; rows: CompareRow[] }

/** "about 15 or more" → "15+", "about 3–4" → "3–4" */
export const shortAtOnce = (s: string): string => s.replace(/^about\s+/, '').replace(/\s+or more$/, '+');

/**
 * The personal plans on sale side by side: price, the computer, bots at once, how much AI (the cards' figure) and the
 * Claude included; or the price, how much AI, the storage and the computers at once where the plans give Usage Credits.
 */
export function compareTable(catalog: CloudCatalog | null | undefined, interval: CloudInterval): CompareTable {
  const v = paywallView(catalog, { mode: 'personal', kind: 'personal', interval, members: 1 });
  const shapes = new Map((catalog?.plans ?? []).map((p) => [p.id, p.shape]));
  const quota = new Map((catalog?.plans ?? []).map((p) => [p.id, p.storageQuotaBytes]));
  const monthly = new Map((catalog?.plans ?? []).map((p) => [p.id, p.monthly]));
  const gives = new Map((catalog?.plans ?? []).map((p) => [p.id, p.gives]));
  const cells = v.cells.filter((c) => shapes.has(c.id));
  if (!cells.length) return { columns: [], rows: [] };
  const shape = (id: CloudPlanId) => shapes.get(id)!;
  const columns = cells.map((c) => ({ id: c.id, name: c.name }));
  const price = { label: v.interval === 'yearly' ? t('shared.plans.compare.priceYear') : t('shared.plans.compare.priceMonth'), values: cells.map((c) => c.price) };
  const storage = { label: t('settings.page.storage'), values: cells.map((c) => `${planStorageGb(shape(c.id), quota.get(c.id))} GB`) };
  if (cells.every((c) => gives.get(c.id))) {
    return {
      columns,
      rows: [
        price,
        { label: t('shared.plans.compare.ai'), values: cells.map((c) => c.stat ?? '') },
        storage,
        { label: t('shared.plans.compare.computers'), values: cells.map((c) => String(gives.get(c.id)!.computers)) },
      ],
    };
  }
  return {
    columns,
    rows: [
      price,
      { label: t('shared.plans.compare.memory'), values: cells.map((c) => `${shape(c.id).memory} GB`) },
      { label: t('shared.plans.compare.processor'), values: cells.map((c) => `${shape(c.id).cpu} vCPU`) },
      storage,
      { label: t('shared.plans.compare.atOnce'), values: cells.map((c) => shortAtOnce(planBotsAtOnce(c.id))) },
      { label: t('shared.plans.compare.ai'), values: cells.map((c) => AI_TIMES[c.id] ?? '') },
      { label: t('shared.plans.compare.claude'), values: cells.map((c) => { const m = monthly.get(c.id); return m ? `$${cloudCreditIncludedUsd(m.amount / 100)}` : ''; }) },
    ],
  };
}

/** What a plan is worth (the site's `VALUE`); the price one only once the catalog gives the smallest plan's. */
export function paywallWorth(catalog: CloudCatalog | null | undefined): Array<{ icon: DetailIcon; title: string; body: string }> {
  const first = (catalog?.plans ?? []).find((p) => p.monthly);
  const price = first?.monthly;
  const flat = first && price
    ? [{ icon: 'clock' as const, title: t('shared.plans.worth.flat'), body: t('shared.plans.worth.flat.body', { plan: first.name, price: price.display }) }]
    : [];
  return [
    { icon: 'bill', title: t('shared.plans.worth.bill'), body: t('shared.plans.worth.bill.body') },
    ...flat,
    { icon: 'laptop', title: t('shared.plans.worth.laptop'), body: t('shared.plans.worth.laptop.body') },
  ];
}

/** Questions before you pay (the site's `CLOUD_FAQS`). */
const FAQS = ['awake', 'hours', 'claude', 'accounts', 'phone', 'privacy', 'cancel', 'payments', 'tax', 'teams'] as const;
export const PAYWALL_FAQS: ReadonlyArray<{ q: string; a: string }> = FAQS.map((id) => ({
  get q() { return t(`shared.plans.faq.${id}`); },
  get a() {
    if (id === 'claude') return `${t('shared.plans.faq.claude.a')} ${creditBonusNote()}`;
    return id === 'teams' ? t('shared.plans.faq.teams.a', { pro: CLOUD_PLAN_SEATS.pro, ultra: CLOUD_PLAN_SEATS.ultra }) : t(`shared.plans.faq.${id}.a`);
  },
}));

/**
 * Which plans have the trial, when not every one on sale does (`trialPlanNames`, the catalog's
 * `trialPlans`): their names ("Starter and Pro") and the others' ("Ultra"); null: every plan has it.
 */
export function trialPlansOf(catalog: Pick<CloudCatalog, 'plans' | 'trialPlans'> | null | undefined): { plans: string; others: string; names: string[] } | null {
  const names = trialPlanNames(catalog);
  if (!names?.length) return null;
  const others = (catalog?.plans ?? []).filter((p) => !RETIRED_PLANS.includes(p.id) && (p.monthly || p.yearly) && !names.includes(p.name)).map((p) => p.name);
  return { plans: joinList(names), others: joinList(others), names };
}

/** The first question while a first plan starts with a trial (the site's FAQ says the same); `price`: what its days cost; `some`: only these plans have it (`trialPlansOf`). */
export const trialFaq = (days: number, price?: string, some?: { plans: string; others: string } | null): { q: string; a: string } => ({
  q: t('shared.plans.faq.trial', { trial: trialName(days, price) }),
  a: price
    ? some ? t('shared.plans.faq.trial.a.paidPlans', { trial: trialFree(days, price), price, plans: some.plans, others: some.others }) : t('shared.plans.faq.trial.a.paid', { trial: trialFree(days, price), price })
    : t('shared.plans.faq.trial.a.free', { trial: trialFree(days, price) }),
});
/** The questions as shown: the trial's first while one is on offer; nothing about an included Claude where the plans give credits instead (`credits`). */
export function paywallFaqs(trialDays = 0, trialPrice?: string, some?: { plans: string; others: string } | null, credits = false): ReadonlyArray<{ q: string; a: string }> {
  const all = credits ? PAYWALL_FAQS.filter((_, i) => FAQS[i] !== 'claude') : PAYWALL_FAQS;
  return trialDays > 0 ? [trialFaq(trialDays, trialPrice, some), ...all] : all;
}

/** The small print under everything: the included AI can change, and tax. */
export const PAYWALL_NOTES: readonly string[] = live([creditBonusNote, () => t('shared.plans.tax')]);
/** The same, with the trial's terms first while one is on offer; only the tax line of them where the plans give credits. */
export function paywallNotes(trialDays = 0, trialPrice?: string, some?: { names: string[] } | null, credits = false): readonly string[] {
  const all = credits ? PAYWALL_NOTES.slice(1) : PAYWALL_NOTES;
  return trialDays > 0 ? [trialNote(trialDays, trialPrice, some?.names), ...all] : all;
}

/**
 * The line above the list of bots in the free week: its whole days left (7 on its first day, 1 on its last). `coming`:
 * someone with no plan (`noPlan`) whose week isn't read yet or hasn't begun, so the line's place is kept and the list
 * doesn't move as it arrives. Null: no such line (a paid plan, the week over).
 */
export function freeWeekLine(status: Pick<BrainStatus, 'plan' | 'caps'> | null | undefined, noPlan: boolean, now = Date.now()): number | 'coming' | null {
  if (!status || (status.plan === 'free' && status.caps?.cloudEndsAt === null)) return noPlan ? 'coming' : null;
  return status.plan === 'free' ? brainDaysLeft(status, now) || null : null;
}
/** "5 days left", "Last day" */
export const freeWeekLeft = (days: number): string => (days > 1 ? tn('shared.plans.daysLeft', days) : t('shared.plans.lastDay'));
