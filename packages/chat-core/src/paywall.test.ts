/**
 * THE paywall (the landing page's PlanCards): what every surface draws from `paywallView` says what the site says.
 */
import { describe, expect, it } from 'vitest';
import type { CloudCatalog, CloudShape } from '@appubot/protocol';
import { AI_TIMES, CREDIT_BONUS_NOTE, FREE_CARD, CUSTOM_CARD, PAYWALL_BREAKPOINTS, freeCard, paywallCss, paywallView, planHasTrial, startFor, stepPeople, trialBadge, trialCtaYour, trialDaysOf, trialNote, trialPlanNames, trialPriceLine, trialPriceOf, trialThen, trialTry } from './paywall';
import { LOCALES, addTranslations, setLocale } from './i18n';
import { TRANSLATIONS } from './i18n/translations';

const price = (cents: number, interval: 'month' | 'year') => ({ amount: cents, currency: 'USD', display: `$${(cents / 100).toLocaleString('en-US')}`, interval, taxInclusive: false });
const shape = (cpu: number, memory: number, disk: number): CloudShape => ({ cpu, memory, disk });
const work = (id: 'team' | 'business' | 'scale', name: string, base: number, s: CloudShape, maxMembers: number) => ({
  id, name, blurb: `${name} blurb`, shape: s, minMembers: 2, maxMembers,
  base: { monthly: price(base * 100, 'month'), yearly: price(base * 1000, 'year') },
  perMember: { monthly: price(2000, 'month'), yearly: price(20000, 'year') },
});
const CATALOG: CloudCatalog = {
  plans: [
    { id: 'starter', name: 'Starter', blurb: 'Starter blurb', shape: shape(2, 4, 12), monthly: price(1900, 'month'), yearly: price(19000, 'year') },
    { id: 'pro', name: 'Pro', blurb: 'Pro blurb', shape: shape(4, 8, 20), monthly: price(4900, 'month'), yearly: price(49000, 'year') },
    { id: 'max', name: 'Max', blurb: 'Max blurb', shape: shape(4, 16, 40), monthly: price(7900, 'month'), yearly: price(79000, 'year') },
    { id: 'ultra', name: 'Ultra', blurb: 'Ultra blurb', shape: shape(4, 32, 80), monthly: price(10900, 'month'), yearly: price(109000, 'year') },
  ],
  work: {
    plans: [work('team', 'Team', 49, shape(4, 8, 20), 5), work('business', 'Business', 79, shape(4, 16, 40), 15), work('scale', 'Scale', 109, shape(4, 32, 80), 30)],
    members: { min: 2, max: 30, default: 5 },
  },
  asOf: 0,
};
const texts = (c: { groups: { rows: { text: string }[] }[] }) => c.groups.flatMap((g) => g.rows.map((r) => r.text));
const buy = (o: Partial<Parameters<typeof paywallView>[1]> = {}) => paywallView(CATALOG, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 2, ...o });
/** a team that has a Work plan (no longer sold) changing it: the only place its cards show */
const teamPlans = (o: Partial<Parameters<typeof paywallView>[1]> = {}) => paywallView(CATALOG, { mode: 'team', kind: 'work', interval: 'monthly', members: 2, ...o });

describe('the paywall', () => {
  it('Personal: Free, Starter, Pro (most popular) and Ultra, four in a row, each with the people it takes, the contact pill under them; Max and Work are no longer offered', () => {
    const v = buy();
    expect(v).toMatchObject({ kind: 'personal', free: true, custom: false, columns: 4, showKinds: false, showStepper: false, contact: true, people: 1, intervals: ['monthly', 'yearly'] });
    // a Work pick (an old link, an old saved choice) opens the personal plans
    expect(buy({ kind: 'work', members: 5 })).toMatchObject({ kind: 'personal', showKinds: false, contact: true });
    expect(v.cells.map((c) => texts(c)[0])).toEqual(['1 user', 'Up to 2 users', 'Up to 5 users']);
    // one more computer is its buyer's alone: no people, no pill
    const add = paywallView(CATALOG, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 2, add: true });
    expect(add.contact).toBe(false);
    expect(texts(add.cells[0]!)[0]).toBe('4 GB memory · 2 vCPU');
    expect(v.cells.map((c) => c.name)).toEqual(['Starter', 'Pro', 'Ultra']);
    const pro = v.cells[1]!;
    expect(pro).toMatchObject({ price: '$49', per: '/ month', struck: '', sub: 'Billed monthly', highlight: true, badge: { text: 'Most popular', tone: 'accent' } });
    expect(pro.button).toEqual({ label: 'Choose Pro', aria: 'Choose Pro', primary: true, disabled: false });
    expect(v.cells[0]!.button.primary).toBe(false);
    expect(v.cells.map((c) => [c.stat, c.after])).toEqual([['1×', 'Everything in Free, and:'], ['2.5×', 'Everything in Starter, and:'], ['5.5×', 'Everything in Pro, and:']]);
    // what every cloud computer does is said once, on the first card
    expect(v.cells[0]!.groups.map((g) => [g.title, g.rows.map((r) => r.text)])).toEqual([
      ['AppuBot computer', ['1 user', '4 GB memory · 2 vCPU', '12 GB storage', 'Sleeps when idle, wakes in seconds', 'No hour limits']],
      ['AI', ['$10 of Claude a month included', 'Or use your ChatGPT, Claude, Google AI or SuperGrok plan', 'Unlimited bots, about 3–4 working at once']],
    ]);
    expect(texts(pro)).toEqual([
      'Up to 2 users', '8 GB memory · 4 vCPU', '20 GB storage',
      '$24 of Claude a month included', 'Or use your ChatGPT, Claude, Google AI or SuperGrok plan', 'Unlimited bots, about 8 working at once',
    ]);
    expect(texts(v.cells[2]!)[3]).toBe('$54 of Claude a month included');
    expect(FREE_CARD).toMatchObject({ price: '$0', per: '/ forever', sub: 'On your own computer' });
    expect(FREE_CARD.groups.flatMap((g) => g.rows.map((r) => r.text))).toEqual([
      'Unlimited bots on your own computer', 'Computer use in your real apps', 'A Telegram line to every bot', 'Routines, teach mode and memory',
      'Mac, Windows, Linux and phone apps', 'Uses your own ChatGPT, Claude, Google AI or SuperGrok plan',
    ]);
  });

  it('the included Claude follows the backend’s boost when it passes one, and a Max plan still shows to its own person', () => {
    expect(texts(buy({ creditBoost: 1 }).cells[1]!)).toContain('$12 of Claude a month included');
    const onMax = paywallView(CATALOG, { mode: 'personal', kind: 'personal', interval: 'monthly', members: 2, current: { plan: 'max', interval: 'monthly' } });
    expect(onMax.cells.map((c) => [c.name, c.button.label])).toEqual([['Starter', 'Downgrade to Starter'], ['Pro', 'Downgrade to Pro'], ['Max', 'Your plan'], ['Ultra', 'Upgrade to Ultra']]);
    expect(onMax.cells[2]!.stat).toBeUndefined();
    expect(AI_TIMES.max).toBeUndefined();
  });

  it('a first plan’s free trial: every button starts it, the line under the price says what follows, a plan change says nothing of it', () => {
    const v = buy({ trialDays: 3 });
    expect(v.trialDays).toBe(3);
    expect(v.cells.map((c) => c.button.label)).toEqual(Array(3).fill('Start 3-day free trial'));
    expect(v.cells[1]).toMatchObject({ price: '$49', sub: '3 days free, then billed monthly' });
    expect(v.cells[1]!.button).toMatchObject({ aria: 'Start 3-day free trial of Pro', primary: true });
    expect(buy({ trialDays: 3, interval: 'yearly' }).cells[1]!.sub).toBe('3 days free, then billed yearly');
    const team = teamPlans({ trialDays: 3, members: 8 });
    expect(team.cells.map((c) => c.button.label)).toEqual(['Up to 5 members', 'Start 3-day free trial', 'Start 3-day free trial']);
    expect(team.cells[1]!.button.aria).toBe('Start 3-day free trial of Business for 8 members');
    const change = paywallView(CATALOG, { mode: 'personal', kind: 'personal', interval: 'monthly', members: 2, current: { plan: 'pro', interval: 'monthly' }, trialDays: 3 });
    expect(change.trialDays).toBe(0);
    expect(change.cells.map((c) => c.button.label)).toEqual(['Downgrade to Starter', 'Your plan', 'Upgrade to Ultra']);
    expect(change.cells[1]!.sub).toBe('Billed monthly');
    expect(buy({ trialDays: 0 }).cells[1]!.button.label).toBe('Choose Pro');
  });

  it('who is offered the trial: a signed-in person by their account, anyone else by the catalog', () => {
    expect(trialDaysOf({ trialDays: 3 })).toBe(3);
    expect(trialDaysOf({ trialDays: 3 }, { trialDays: 0 })).toBe(0);
    expect(trialDaysOf({ trialDays: 3 }, {})).toBe(0);
    expect(trialDaysOf({}, { trialDays: 3 })).toBe(3);
    expect(trialDaysOf(null)).toBe(0);
    expect(trialCtaYour(3)).toBe('Start your 3-day free trial');
    expect(trialTry(3)).toBe('Try free for 3 days');
    expect(trialThen(3, '$49', '/ month')).toBe('3 days free, then $49 / month');
    expect(trialNote(3)).toContain('cancelling before then costs nothing');
  });

  // 2026-11-19: the backend may charge for the trial's days ($1). Nothing says "free" then
  it('a trial that costs something says what, on every wording', () => {
    expect(trialPriceOf({ trialPrice: { amount: 100, currency: 'USD', display: '$1', interval: 'once', taxInclusive: false } })).toBe('$1');
    expect(trialPriceOf({})).toBeUndefined();
    expect(trialPriceOf(null)).toBeUndefined();
    expect(trialCtaYour(3, '$1')).toBe('Start your 3-day trial for $1');
    expect(trialTry(3, '$1')).toBe('Try 3 days for $1');
    expect(trialThen(3, '$49', '/ month', '$1')).toBe('3 days for $1, then $49 / month');
    expect(trialNote(3, '$1')).toContain('The $1 is charged when you start');
    expect(trialNote(3, '$1')).not.toContain('free');
    expect(trialBadge('$1')).toBe('Trial');
    expect(trialBadge()).toBe('Free trial');
    const v = paywallView(CATALOG, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 2, trialDays: 3, trialPrice: '$1' });
    expect(v.trialPrice).toBe('$1');
    // 2026-12-19: a priced trial's card leads with it ("$1 for 3 days, then $49/mo") and its button says "Start for $1"
    expect(v.cells[1]!.button.label).toBe('Start for $1');
    expect(v.cells[1]!.trial).toEqual({ cost: '$1', before: 'for 3 days, then ', then: '$49/mo', after: '' });
    expect(v.cells[1]!.sub).toBe('Billed monthly');
    // someone changing a plan is offered no trial, so no price of one either
    expect(paywallView(CATALOG, { mode: 'personal', kind: 'personal', interval: 'monthly', members: 2, current: { plan: 'pro', interval: 'monthly' }, trialDays: 3, trialPrice: '$1' }).trialPrice).toBeUndefined();
  });

  // 2026-12-19: the trial is on Starter and Pro only; Ultra is paid in full from the first day
  describe('a trial on some plans only (`trialPlans`)', () => {
    const SOME: CloudCatalog = { ...CATALOG, trialDays: 3, trialPlans: ['starter', 'pro'] };
    const view = (o: Partial<Parameters<typeof paywallView>[1]> = {}) => paywallView(SOME, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 2, trialDays: 3, trialPrice: '$1', ...o });

    it('Starter and Pro lead with "$1 for 3 days, then …" and "Start for $1"; Ultra shows its price and is chosen as ever', () => {
      const v = view();
      expect(v.trialDays).toBe(3);
      expect(v.trialPrice).toBe('$1');
      expect(v.cells.map((c) => c.button.label)).toEqual(['Start for $1', 'Start for $1', 'Choose Ultra']);
      expect(v.cells.map((c) => c.trial && `${c.trial.cost} ${c.trial.before}${c.trial.then}${c.trial.after}`)).toEqual(['$1 for 3 days, then $19/mo', '$1 for 3 days, then $49/mo', undefined]);
      const ultra = v.cells[2]!;
      expect(ultra).toMatchObject({ price: '$109', per: '/ month', sub: 'Billed monthly', struck: '' });
      expect(ultra.trial).toBeUndefined();
      expect(ultra.button.aria).toBe('Choose Ultra');
      expect(v.cells[0]!.button.aria).toBe('Start for $1 of Starter, $1 for 3 days, then $19/mo');
      // the card's own price stays as it was, for whatever reads it
      expect(v.cells[0]).toMatchObject({ price: '$19', per: '/ month' });
    });

    it('Yearly: the trial plans say the year\'s price after the trial, with no struck price; Ultra keeps its own', () => {
      const v = view({ interval: 'yearly' });
      expect(v.cells[1]).toMatchObject({ struck: '', sub: '$40.83 a month, billed yearly', trial: { cost: '$1', before: 'for 3 days, then ', then: '$490/yr', after: '' } });
      expect(v.cells[2]).toMatchObject({ price: '$1,090', struck: '$1,308' });
      expect(v.cells[2]!.trial).toBeUndefined();
    });

    it('a free trial on some plans: their buttons start it, the others are chosen', () => {
      const v = view({ trialPrice: undefined });
      expect(v.cells.map((c) => c.button.label)).toEqual(['Start 3-day free trial', 'Start 3-day free trial', 'Choose Ultra']);
      expect(v.cells.map((c) => c.sub)).toEqual(['3 days free, then billed monthly', '3 days free, then billed monthly', 'Billed monthly']);
      expect(v.cells.every((c) => !c.trial)).toBe(true);
    });

    it('no plan on sale with the trial: none is offered', () => {
      const v = paywallView({ ...SOME, trialPlans: [] }, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 2, trialDays: 3, trialPrice: '$1' });
      expect(v.trialDays).toBe(0);
      expect(v.trialPrice).toBeUndefined();
      expect(v.cells.map((c) => c.button.label)).toEqual(['Choose Starter', 'Choose Pro', 'Choose Ultra']);
    });

    it('a catalog from before `trialPlans`: every plan has it', () => {
      expect(view().cells.length).toBe(3);
      const old = paywallView({ ...SOME, trialPlans: undefined }, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 2, trialDays: 3, trialPrice: '$1' });
      expect(old.cells.map((c) => c.button.label)).toEqual(['Start for $1', 'Start for $1', 'Start for $1']);
      expect(planHasTrial({}, 'ultra')).toBe(true);
      expect(trialPlanNames({ ...SOME, trialPlans: undefined })).toBeNull();
    });

    it('the days a pick starts with, by plan; the note names the plans that have it', () => {
      expect(trialDaysOf(SOME, null, 'starter')).toBe(3);
      expect(trialDaysOf(SOME, null, 'ultra')).toBe(0);
      expect(trialDaysOf(SOME, { trialDays: 3 }, 'pro')).toBe(3);
      expect(trialDaysOf(SOME, { trialDays: 0 }, 'pro')).toBe(0);
      expect(trialDaysOf(SOME)).toBe(3);
      expect(trialPlanNames(SOME)).toEqual(['Starter', 'Pro']);
      expect(trialNote(3, '$1', trialPlanNames(SOME))).toBe('Starter and Pro start with 3 days for $1. The $1 is charged when you start; the plan’s price is charged when the trial ends, unless you cancel before then.');
      expect(trialNote(3, '$1', null)).toContain('Every plan starts with 3 days for $1');
    });

    it('in another language, the price stays where the language puts it', () => {
      addTranslations(TRANSLATIONS);
      setLocale('de');
      try {
        const line = trialPriceLine(3, '$1', '$19', 'monthly');
        expect(line).toEqual({ cost: '$1', before: 'für 3 Tage, danach ', then: '$19/Monat', after: '' });
        expect(startFor('$1')).toBe('Für $1 starten');
        setLocale('ja');
        expect(trialPriceLine(3, '$1', '$190', 'yearly')).toEqual({ cost: '$1', before: 'で3日間、その後', then: '$190/年', after: '' });
      } finally { setLocale('en'); }
    });
  });

  it('Yearly: the year’s price, twelve months struck through, the month it comes to', () => {
    const pro = buy({ interval: 'yearly' }).cells[1]!;
    expect(pro).toMatchObject({ price: '$490', per: '/ year', struck: '$588', sub: '$40.83 a month, billed yearly' });
  });

  it('Work: Team, Business, Scale (best value) and Custom; "Up to N members" on the button only when the team is bigger', () => {
    const at5 = teamPlans({ members: 5 });
    expect(at5).toMatchObject({ kind: 'work', free: false, custom: true, columns: 4, people: 5, contact: false });
    expect(at5.cells.map((c) => [c.name, c.price, c.off, c.button.label])).toEqual([
      ['Team', '$129', false, 'Choose Team'], ['Business', '$159', false, 'Choose Business'], ['Scale', '$189', false, 'Choose Scale'],
    ]);
    expect(at5.cells[2]).toMatchObject({ highlight: true, badge: { text: 'Best value' } });
    expect(at5.cells[0]!.button.aria).toBe('Choose Team for 5 members');
    expect(at5.cells.map((c) => [c.stat, c.after])).toEqual([['1×', undefined], ['1.5×', 'Everything in Team, and:'], ['2×', 'Everything in Business, and:']]);
    // the team's price: a quarter of it, twice, shared
    expect(texts(at5.cells[0]!)).toContain('$64 of Claude a month included, shared');
    expect(texts(at5.cells[0]!)).toContain('5 members · full');
    expect(texts(at5.cells[0]!)).toContain('$129 = $49 + $80 for 4 extra members');
    expect(texts(at5.cells[0]!)).toContain('Admin and member roles');
    expect(texts(at5.cells[1]!)).toContain('5 members · room for 10 more at $20 each');
    expect(texts(at5.cells[1]!)).not.toContain('Admin and member roles');
    expect(texts(teamPlans({ members: 2, interval: 'yearly' }).cells[0]!)).toContain('2 members · room for 3 more at $200 each a year');
    const at12 = teamPlans({ members: 12 });
    expect(at12.cells[0]).toMatchObject({ off: true, button: { label: 'Up to 5 members', disabled: true, primary: false } });
    expect(at12.cells[0]!.groups[2]!.rows.slice(0, 2).map((r) => r.text)).toEqual(['Up to 5 members, too small for 12', '$49 + $20 each per extra member']);
    expect(at12.cells[1]).toMatchObject({ off: false, price: '$299', button: { label: 'Choose Business', disabled: false } });
    expect(CUSTOM_CARD).toMatchObject({ price: 'Let\'s talk', sub: 'Priced for your team', talk: 'Talk to us', email: 'Email us' });
  });

  it('the stepper: past 1 person it moves to Work at 2, below 2 back to Personal; a team stays a team', () => {
    expect(stepPeople('buy', 'personal', 2)).toEqual({ kind: 'work', members: 2 });
    expect(stepPeople('buy', 'work', 1)).toEqual({ kind: 'personal' });
    expect(stepPeople('buy', 'work', 31)).toEqual({ kind: 'work', members: 30 });
    expect(stepPeople('team', 'work', 1)).toEqual({ kind: 'work', members: 2 });
  });

  it('someone on a plan: theirs marked, the rest Upgrade / Downgrade / Switch to yearly; no Free, no switch', () => {
    const v = paywallView(CATALOG, { mode: 'personal', kind: 'personal', interval: 'monthly', members: 2, current: { plan: 'pro', interval: 'monthly' } });
    expect(v).toMatchObject({ free: false, showKinds: false, showStepper: false, columns: 3 });
    expect(v.cells.map((c) => c.button.label)).toEqual(['Downgrade to Starter', 'Your plan', 'Upgrade to Ultra']);
    expect(v.cells[1]).toMatchObject({ current: true, highlight: true, badge: { text: 'Current plan' }, button: { disabled: true } });
    expect(v.cells[2]!.button.primary).toBe(true);
    const yearly = paywallView(CATALOG, { mode: 'personal', kind: 'personal', interval: 'yearly', members: 2, current: { plan: 'pro', interval: 'monthly' } });
    expect(yearly.cells[1]!.button).toMatchObject({ label: 'Switch to yearly', primary: true, disabled: false });
  });

  it('one more computer: the personal plans, each button adding that plan, with no trial and nothing else around the cards', () => {
    const add = (o: Partial<Parameters<typeof paywallView>[1]> = {}) => paywallView({ ...CATALOG, trialDays: 3, trialPrice: price(100, 'month') }, { mode: 'personal', add: true, kind: 'personal', interval: 'monthly', members: 2, trialDays: 3, trialPrice: '$1', ...o });
    const v = add();
    expect(v).toMatchObject({ kind: 'personal', free: false, custom: false, columns: 3, showKinds: false, showStepper: false, trialDays: 0, intervals: ['monthly', 'yearly'] });
    expect(v.trialPrice).toBeUndefined();
    expect(v.cells.map((c) => [c.name, c.button.label, c.button.aria, c.button.disabled])).toEqual([['Starter', 'Add Starter', 'Add Starter', false], ['Pro', 'Add Pro', 'Add Pro', false], ['Ultra', 'Add Ultra', 'Add Ultra', false]]);
    expect(v.cells.map((c) => [c.price, c.sub])).toEqual([['$19', 'Billed monthly'], ['$49', 'Billed monthly'], ['$109', 'Billed monthly']]);
    expect(v.cells.every((c) => !c.current)).toBe(true);
    expect(add({ interval: 'yearly' }).cells.map((c) => c.button.label)).toEqual(['Add Starter', 'Add Pro', 'Add Ultra']);
    // a plan change is never worded as adding
    const change = add({ current: { plan: 'pro', interval: 'monthly' } });
    expect(change.cells.map((c) => c.button.label)).toEqual(['Downgrade to Starter', 'Your plan', 'Upgrade to Ultra']);
  });

  it('a plan\'s cloud storage, once the catalog gives it, in place of its computer\'s disk', () => {
    const GB = 1024 ** 3;
    const quotas: Record<string, number> = { starter: GB, pro: 5 * GB, ultra: 20 * GB };
    const v = paywallView({ ...CATALOG, plans: CATALOG.plans.map((p) => (quotas[p.id] ? { ...p, storageQuotaBytes: quotas[p.id] } : p)) }, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 1 });
    expect(v.cells.map((c) => texts(c)[2])).toEqual(['1 GB storage', '5 GB storage', '20 GB storage']);
  });

  it('sold out: nothing can be chosen', () => {
    expect(buy({ soldOut: true }).cells.every((c) => c.button.disabled)).toBe(true);
  });

  it('the CSS: separate cards, one column on phones, two across on tablets, the whole row from 976px; the desktop one row always', () => {
    const css = paywallCss({ light: '.light', dark: '.dark' });
    const b = PAYWALL_BREAKPOINTS;
    expect(css).toContain(`@container (min-width:${b.two}px){.pw:not([data-row]) .pw-cols:not([data-cols="1"]){grid-template-columns:repeat(2,minmax(0,1fr))}}`);
    expect(css).toContain(`@container (min-width:${b.full}px){\n.pw:not([data-row]) .pw-cols[data-cols="4"]{grid-template-columns:repeat(4,minmax(0,1fr))}`);
    expect(css).toMatch(/\n\.pw\[data-row\] \.pw-cols\[data-cols="4"\]\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)\}/);
    expect(css).toContain(`@container (max-width:${b.full - 0.02}px){\n.pw[data-row] .pw-seg`);
    // flat fills: no gradient anywhere
    expect(css).not.toMatch(/gradient/);
    expect(CREDIT_BONUS_NOTE).toBe('How much AI each plan includes can change; we tell you before it does.');
  });
});

describe('plans with Usage Credits', () => {
  const GB = 1024 ** 3;
  const GIVES: Record<string, { credits: number; computers: number; gb: number }> = { starter: { credits: 200, computers: 2, gb: 12 }, pro: { credits: 500, computers: 3, gb: 20 }, ultra: { credits: 1000, computers: 5, gb: 80 } };
  const credits = <P extends { id: string }>(p: P, like = p.id) => { const { gb, ...gives } = GIVES[like]!; return { ...p, gives, storageQuotaBytes: gb * GB }; };
  /** the plans on sale there: Max isn't among them */
  const NEW: CloudCatalog = {
    ...CATALOG, freeCloud: { days: 7, credits: 1, aiCredits: 10 }, plans: CATALOG.plans.filter((p) => p.id !== 'max').map((p) => credits(p)),
    work: { ...CATALOG.work!, plans: CATALOG.work!.plans.map((p) => credits(p, p.id === 'team' ? 'pro' : 'ultra')) },
  };

  it('each card says how many times Starter it gives, its files and computers at once, and nothing of included Claude, hours or one computer’s size', () => {
    const v = paywallView(NEW, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 1 });
    expect(v.cells.map((c) => [c.name, c.stat])).toEqual([['Starter', '1×'], ['Pro', '2.5×'], ['Ultra', '5×']]);
    expect(v.cells.map((c) => c.groups.map((g) => [g.title, g.rows.map((r) => r.text)]))).toEqual([
      [['AppuBot Cloud', ['1 user', '12 GB storage', '2 cloud computers at once', 'No message limits']], ['AI', ['Credits pay for cloud computers and AI', 'Or use your ChatGPT, Claude or Grok plan']]],
      [['AppuBot Cloud', ['Up to 2 users', '20 GB storage', '3 cloud computers at once']], ['AI', ['Credits pay for cloud computers and AI', 'Or use your ChatGPT, Claude or Grok plan']]],
      [['AppuBot Cloud', ['Up to 5 users', '80 GB storage', '5 cloud computers at once']], ['AI', ['Credits pay for cloud computers and AI', 'Or use your ChatGPT, Claude or Grok plan']]],
    ]);
  });

  it('say what the big figure is of: Usage Credits, or AI where the catalog has no credits', () => {
    const subs = (catalog: CloudCatalog) => paywallView(catalog, { mode: 'buy', kind: 'personal', interval: 'monthly', members: 1 }).cells.map((c) => c.statSub);
    expect(subs(NEW)).toEqual(['Usage Credits', 'Usage Credits', 'Usage Credits']);
    expect(subs(CATALOG)).toEqual(['AI', 'AI', 'AI']);
    // no figure, no line
    expect(subs({ ...NEW, plans: NEW.plans.map((p, i) => ({ ...p, gives: { ...p.gives!, credits: i ? 500 : 0 } })) })[0]).toBeUndefined();
    addTranslations(TRANSLATIONS);
    try {
      for (const { code } of LOCALES.filter((l) => l.code !== 'en')) {
        setLocale(code, false);
        for (const sub of subs(NEW)) expect(sub, code).not.toMatch(/Usage Credits|shared\.|^$/);
      }
    } finally { setLocale('en', false); }
  });

  it('the figure follows the catalog’s credits, in halves and never rounded up, against the smallest plan of its row that has any', () => {
    const stats = (...credits: number[]) => {
      const plans = NEW.plans.map((p, i) => ({ ...p, gives: { credits: credits[i]!, computers: 1 } }));
      return paywallView({ ...NEW, plans }, { mode: 'buy', kind: 'personal', interval: 'yearly', members: 1 }).cells.map((c) => c.stat);
    };
    expect(stats(200, 500, 1000)).toEqual(['1×', '2.5×', '5×']);
    expect(stats(200, 499, 1099)).toEqual(['1×', '2×', '5×']);
    expect(stats(300, 890, 1049)).toEqual(['1×', '2.5×', '3×']);
    expect(stats(200, 0, 1000)).toEqual(['1×', undefined, '5×']);
    expect(stats(0, 500, 1000)).toEqual([undefined, '1×', '2×']);
  });

  it('a catalog that says no credits keeps its own figures', () => {
    for (const interval of ['monthly', 'yearly'] as const) {
      expect(paywallView(CATALOG, { mode: 'buy', kind: 'personal', interval, members: 1 }).cells.map((c) => c.stat)).toEqual(['1×', '2.5×', '5.5×']);
      expect(paywallView(CATALOG, { mode: 'team', kind: 'work', interval, members: 5 }).cells.map((c) => c.stat)).toEqual(['1×', '1.5×', '2×']);
    }
  });

  it('a team’s cards say the same beside their member rows', () => {
    const v = paywallView(NEW, { mode: 'team', kind: 'work', interval: 'monthly', members: 5 });
    expect(v.cells.map((c) => c.stat)).toEqual(['1×', '2×', '2×']);
    for (const c of v.cells) expect(texts(c).join(' ')).not.toMatch(/of Claude a month|vCPU|hour/);
    expect(v.cells[0]!.groups.map((g) => g.title)).toEqual(['AppuBot Cloud', 'AI', 'Team']);
  });

  it('a plan with no credits (a team’s) says its files and computers, and nothing of credits or included Claude', () => {
    const none: CloudCatalog = { ...NEW, work: { ...NEW.work!, plans: NEW.work!.plans.map((p) => ({ ...p, gives: { credits: 0, computers: p.gives!.computers } })) } };
    const v = paywallView(none, { mode: 'team', kind: 'work', interval: 'monthly', members: 2 });
    for (const c of v.cells) {
      expect(c.stat).toBeUndefined();
      expect(texts(c).join(' ')).not.toMatch(/redit|of Claude a month|vCPU/);
    }
    expect(v.cells[0]!.groups.slice(0, 2).map((g) => g.rows.map((r) => r.text))).toEqual([['20 GB storage', '3 cloud computers at once', 'No message limits'], ['Uses your own ChatGPT, Claude or Grok plan']]);
  });

  it('Free adds its days and its credit in the cloud; without them it is the card as before', () => {
    expect(freeCard(NEW).groups.map((g) => g.title)).toEqual(['Your computer', 'AppuBot Cloud']);
    expect(freeCard(NEW).groups[0]!.rows.at(-1)!.text).toBe('Uses your own ChatGPT, Claude, Google AI or SuperGrok plan');
    expect(freeCard(NEW).groups[1]!.rows.map((r) => r.text)).toEqual(['7 days in the cloud', '10 Usage Credits for AI (DeepSeek)', '1 Usage Credit for a cloud computer']);
    expect(freeCard({ freeCloud: { days: 7, credits: 1 } }).groups[1]!.rows.map((r) => r.text)).toEqual(['7 days in the cloud', '1 Usage Credit for a cloud computer']);
    expect(freeCard(CATALOG)).toEqual(FREE_CARD);
    expect(freeCard()).toEqual(FREE_CARD);
  });

  it('Free promises no phone app and no Telegram where those come with a plan', () => {
    const mine = ['Unlimited bots on your own computer', 'Computer use in your real apps', 'Routines, teach mode and memory', 'Mac, Windows and Linux apps', 'Uses your own ChatGPT, Claude, Google AI or SuperGrok plan'];
    expect(freeCard({ ...CATALOG, reachPlan: true }).groups.flatMap((g) => g.rows.map((r) => r.text))).toEqual(mine);
    expect(freeCard({ ...NEW, reachPlan: true }).groups[0]!.rows.map((r) => r.text)).toEqual(mine);
    expect(freeCard({ ...CATALOG, reachPlan: false })).toEqual(FREE_CARD);
  });

  it('and the first paid card opens with them, there alone', () => {
    const line = 'AppuBot on your phone, on the web and in chat apps';
    const buy = { mode: 'buy', kind: 'personal', interval: 'monthly', members: 1 } as const;
    for (const c of [CATALOG, NEW]) {
      expect(paywallView({ ...c, reachPlan: true }, buy).cells.map((x) => texts(x).indexOf(line))).toEqual([0, -1, -1]);
      expect(paywallView(c, buy).cells.flatMap(texts)).not.toContain(line);
      expect(paywallView({ ...c, reachPlan: true }, { ...buy, add: true }).cells.flatMap(texts)).not.toContain(line);
    }
  });

  it('someone on a plan the catalog no longer has moves up and down from where it was', () => {
    const v = paywallView(NEW, { mode: 'personal', kind: 'personal', interval: 'monthly', members: 1, current: { plan: 'max', interval: 'monthly' } });
    expect(v.cells.map((c) => [c.name, c.current, c.button.label])).toEqual([['Starter', false, 'Downgrade to Starter'], ['Pro', false, 'Downgrade to Pro'], ['Ultra', false, 'Upgrade to Ultra']]);
  });
});
