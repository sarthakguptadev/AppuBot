/**
 * THE paywall (the landing page's PlanCards): what every surface draws from `paywallView` says what the site says.
 */
import { describe, expect, it } from 'vitest';
import type { CloudCatalog, CloudShape } from '@appubot/protocol';
import { AI_TIMES, CREDIT_BONUS_NOTE, FREE_CARD, CUSTOM_CARD, PAYWALL_BREAKPOINTS, paywallCss, paywallView, stepPeople, trialBadge, trialCtaYour, trialDaysOf, trialNote, trialPriceOf, trialThen, trialTry } from './paywall';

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

describe('the paywall', () => {
  it('Personal: Free, Starter, Pro (most popular) and Ultra, four in a row; Max is no longer offered', () => {
    const v = buy();
    expect(v).toMatchObject({ kind: 'personal', free: true, custom: false, columns: 4, showKinds: true, showStepper: true, people: 1, intervals: ['monthly', 'yearly'] });
    expect(v.cells.map((c) => c.name)).toEqual(['Starter', 'Pro', 'Ultra']);
    const pro = v.cells[1]!;
    expect(pro).toMatchObject({ price: '$49', per: '/ month', struck: '', sub: 'Billed monthly', highlight: true, badge: { text: 'Most popular', tone: 'accent' } });
    expect(pro.button).toEqual({ label: 'Choose Pro', aria: 'Choose Pro', primary: true, disabled: false });
    expect(v.cells[0]!.button.primary).toBe(false);
    expect(v.cells.map((c) => [c.stat, c.after])).toEqual([['1×', 'Everything in Free, and:'], ['2.5×', 'Everything in Starter, and:'], ['5.5×', 'Everything in Pro, and:']]);
    // what every cloud computer does is said once, on the first card
    expect(v.cells[0]!.groups.map((g) => [g.title, g.rows.map((r) => r.text)])).toEqual([
      ['AppuBot computer', ['4 GB memory · 2 vCPU', '12 GB storage', 'Sleeps when idle, wakes in seconds', 'No hour limits']],
      ['AI', ['$10 of Claude a month included', 'Or use your ChatGPT, Claude, Google AI or SuperGrok plan', 'Unlimited bots, about 3–4 working at once']],
    ]);
    expect(texts(pro)).toEqual([
      '8 GB memory · 4 vCPU', '20 GB storage',
      '$24 of Claude a month included', 'Or use your ChatGPT, Claude, Google AI or SuperGrok plan', 'Unlimited bots, about 8 working at once',
    ]);
    expect(texts(v.cells[2]!)[2]).toBe('$54 of Claude a month included');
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
    const team = buy({ trialDays: 3, kind: 'work', members: 8 });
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
    expect(v.cells[1]!.button.label).toBe('Start 3-day trial for $1');
    expect(v.cells[1]!.sub).toBe('3 days for $1, then billed monthly');
    // someone changing a plan is offered no trial, so no price of one either
    expect(paywallView(CATALOG, { mode: 'personal', kind: 'personal', interval: 'monthly', members: 2, current: { plan: 'pro', interval: 'monthly' }, trialDays: 3, trialPrice: '$1' }).trialPrice).toBeUndefined();
  });

  it('Yearly: the year’s price, twelve months struck through, the month it comes to', () => {
    const pro = buy({ interval: 'yearly' }).cells[1]!;
    expect(pro).toMatchObject({ price: '$490', per: '/ year', struck: '$588', sub: '$40.83 a month, billed yearly' });
  });

  it('Work: Team, Business, Scale (best value) and Custom; "Up to N members" on the button only when the team is bigger', () => {
    const at5 = buy({ kind: 'work', members: 5 });
    expect(at5).toMatchObject({ kind: 'work', free: false, custom: true, columns: 4, people: 5 });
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
    expect(texts(buy({ kind: 'work', members: 2, interval: 'yearly' }).cells[0]!)).toContain('2 members · room for 3 more at $200 each a year');
    const at12 = buy({ kind: 'work', members: 12 });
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
