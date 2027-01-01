import { describe, expect, it } from 'vitest';
import type { BrainStatus, CloudCatalog, CloudPrice } from '@appubot/protocol';
import { LOCALES, addTranslations, setLocale } from './i18n';
import { TRANSLATIONS } from './i18n/translations';
import { PAYWALL_FAQS, PAYWALL_NOTES, buyTerms, compareTable, freeWeekLeft, freeWeekLine, paywallFaqs, paywallGives, paywallIncluded, paywallLead, paywallNotes, paywallWorth, phonePaywall, pickedPlan, shortAtOnce, trialPlansOf } from './phonePlans';

const usd = (dollars: number, interval: 'month' | 'year'): CloudPrice => ({ amount: dollars * 100, currency: 'USD', display: `$${dollars}`, interval, taxInclusive: false });
const plan = (id: 'starter' | 'pro' | 'max' | 'ultra', name: string, monthly: number, shape: { cpu: number; memory: number; disk: number }) => ({
  id, name, blurb: `${name} blurb`, shape, monthly: usd(monthly, 'month'), yearly: usd(monthly * 10, 'year'),
});
const CATALOG = {
  asOf: 0,
  plans: [
    plan('starter', 'Starter', 19, { cpu: 2, memory: 4, disk: 12 }),
    plan('pro', 'Pro', 49, { cpu: 4, memory: 8, disk: 20 }),
    plan('max', 'Max', 79, { cpu: 4, memory: 16, disk: 40 }),
    plan('ultra', 'Ultra', 109, { cpu: 4, memory: 32, disk: 80 }),
  ],
} as unknown as CloudCatalog;

describe('the paywall’s details', () => {
  it('lays the plans side by side', () => {
    const t = compareTable(CATALOG, 'monthly');
    // Max is no longer offered
    expect(t.columns.map((c) => c.name)).toEqual(['Starter', 'Pro', 'Ultra']);
    expect(t.rows.map((r) => [r.label, ...r.values])).toEqual([
      ['Price a month', '$19', '$49', '$109'],
      ['Memory', '4 GB', '8 GB', '32 GB'],
      ['Processor', '2 vCPU', '4 vCPU', '4 vCPU'],
      ['Storage', '12 GB', '20 GB', '80 GB'],
      ['Bots at once', '3–4', '8', '30+'],
      ['AI', '1×', '2.5×', '5.5×'],
      ['Claude a month', '$10', '$24', '$54'],
    ]);
    // the included Claude is the monthly price's, on yearly too
    expect(compareTable(CATALOG, 'yearly').rows.map((r) => r.values)).toContainEqual(['$10', '$24', '$54']);
    expect(compareTable(CATALOG, 'yearly').rows[0]).toMatchObject({ label: 'Price a year', values: ['$190', '$490', '$1090'] });
  });

  it('shows each plan\'s cloud storage once the catalog gives it', () => {
    const GB = 1024 ** 3;
    const gb: Record<string, number> = { starter: 1, pro: 5, max: 10, ultra: 20 };
    const brain = { ...CATALOG, plans: CATALOG.plans.map((p) => ({ ...p, storageQuotaBytes: gb[p.id]! * GB })) } as CloudCatalog;
    expect(compareTable(brain, 'monthly').rows.find((r) => r.label === 'Storage')!.values).toEqual(['1 GB', '5 GB', '20 GB']);
  });

  it('compares how much AI, storage and computers at once where the plans give Usage Credits, and says nothing of included Claude', () => {
    const gives: Record<string, { credits: number; computers: number }> = { starter: { credits: 200, computers: 2 }, pro: { credits: 500, computers: 3 }, ultra: { credits: 1000, computers: 5 } };
    const cloud = { ...CATALOG, plans: CATALOG.plans.filter((p) => p.id !== 'max').map((p) => ({ ...p, gives: gives[p.id]! })) } as CloudCatalog;
    expect(compareTable(cloud, 'monthly').rows.map((r) => [r.label, ...r.values])).toEqual([
      ['Price a month', '$19', '$49', '$109'],
      ['AI', '1×', '2.5×', '5×'],
      ['Storage', '12 GB', '20 GB', '80 GB'],
      ['Computers at once', '2', '3', '5'],
    ]);
    expect(paywallGives(true).map((g) => g.icon)).toEqual(['always', 'screen']);
    expect(paywallFaqs(0, undefined, null, true).map((f) => f.q)).toEqual(PAYWALL_FAQS.map((f) => f.q).filter((q) => q !== 'Is Claude included with a plan?'));
    expect(paywallNotes(0, undefined, null, true)).toEqual(['Tax is added at checkout where it applies.']);
  });

  it('has no table without plans', () => {
    expect(compareTable(null, 'monthly')).toEqual({ columns: [], rows: [] });
  });

  it('shortens how many bots work at once', () => {
    expect(shortAtOnce('about 3–4')).toBe('3–4');
    expect(shortAtOnce('about 15 or more')).toBe('15+');
  });

  it('says the smallest plan costs one flat price, in the catalog\'s currency, and nothing about hours', () => {
    const worth = paywallWorth(CATALOG);
    expect(worth.map((w) => w.title)).toEqual(['No second AI bill', 'One flat price', 'No computer left on at home']);
    expect(worth[1]?.body).toContain('Starter is $19 a month');
    const rupees = { ...CATALOG, plans: CATALOG.plans.map((p) => ({ ...p, monthly: { ...p.monthly!, currency: 'INR', display: '₹1,599' } })) } as CloudCatalog;
    expect(paywallWorth(rupees)[1]?.body).toContain('Starter is ₹1,599 a month');
    expect(paywallWorth(null)).toHaveLength(2);
  });

  it('says the AI is included, never a launch offer, and that it can change', () => {
    expect(PAYWALL_NOTES[0]).toBe('How much AI each plan includes can change; we tell you before it does.');
    expect(PAYWALL_FAQS.find((f) => f.q.startsWith('Is Claude included'))?.a).toContain('Every paid plan includes Claude each month');
    expect(JSON.stringify(PAYWALL_FAQS)).not.toMatch(/launch offer|allowance|Max/);
  });

  it('with a free trial on offer: the lead says it, its question comes first and its terms lead the small print', () => {
    expect(paywallLead(3)).toContain('free for 3 days');
    expect(paywallLead(0)).not.toContain('free');
    expect(paywallFaqs(3)[0]).toMatchObject({ q: 'How does the 3-day free trial work?' });
    expect(paywallFaqs(3)[0]?.a).toContain('you pay nothing');
    expect(paywallFaqs(3)).toHaveLength(PAYWALL_FAQS.length + 1);
    expect(paywallFaqs(0)).toBe(PAYWALL_FAQS);
    expect(paywallNotes(3)[0]).toContain('3 days free');
    expect(paywallNotes(0)).toBe(PAYWALL_NOTES);
  });

  it('with the trial on some plans only: its question and note name them, and say the others are paid in full', () => {
    const some = trialPlansOf({ ...CATALOG, trialPlans: ['starter', 'pro'] } as unknown as CloudCatalog);
    expect(some).toEqual({ plans: 'Starter and Pro', others: 'Ultra', names: ['Starter', 'Pro'] });
    expect(paywallFaqs(3, '$1', some)[0]?.a).toMatch(/^Starter and Pro start with 3 days for \$1; Ultra is paid in full from the first day\. We charge \$1 to start the trial/);
    expect(paywallNotes(3, '$1', some)[0]).toBe('Starter and Pro start with 3 days for $1. The $1 is charged when you start; the plan’s price is charged when the trial ends, unless you cancel before then.');
    // a catalog from before: every plan has it, as before
    expect(trialPlansOf(CATALOG)).toBeNull();
    expect(paywallFaqs(3, '$1', null)[0]?.a).toMatch(/^Your first plan, whichever you pick/);
  });

  it('with a trial whose days cost something: every line says the price instead of free', () => {
    expect(paywallLead(3, '$1')).toBe('Try it for 3 days for $1: a computer of their own in the cloud, nothing to set up.');
    // on the cloud brain: bots that keep working in the cloud, and no computer kept awake or asleep
    expect(paywallLead(3, '$1', true)).toBe('Try it for 3 days for $1: your bots keep working in the cloud, nothing to set up.');
    expect(paywallLead(0, undefined, true)).toBe('Your bots keep working in the cloud, with a computer whenever they need one.');
    expect(paywallIncluded(true).map((i) => i.icon)).not.toContain('sleep');
    expect(paywallIncluded(false).map((i) => i.icon)).toContain('sleep');
    expect(paywallIncluded(true).map((i) => i.text)).toContain('AppuBot on your phone, on the web and in chat apps');
    expect(paywallIncluded(true).map((i) => i.text)).toContain('Your own server');
    const reach = paywallIncluded(true, true).map((i) => i.text);
    expect(reach).toContain('Your own computer, from your phone and the web');
    expect(reach).not.toContain('AppuBot on your phone, on the web and in chat apps');
    expect(paywallFaqs(3, '$1')[0]).toMatchObject({ q: 'How does the 3-day trial for $1 work?' });
    expect(paywallFaqs(3, '$1')[0]?.a).toContain('We charge $1 to start it');
    expect(paywallFaqs(3, '$1')[0]?.a).toContain('you pay nothing more');
    expect(paywallNotes(3, '$1')[0]).toContain('3 days for $1');
    for (const s of [paywallLead(3, '$1'), paywallFaqs(3, '$1')[0]!.q, paywallNotes(3, '$1')[0]!]) expect(s).not.toMatch(/free/i);
  });
});

describe('the free week, above the list of bots', () => {
  const DAY = 86_400_000, NOW = 1_800_000_000_000;
  const at = (plan: 'free' | 'pro', cloudEndsAt: number | null) => ({ plan, caps: { cloudEndsAt } }) as unknown as Pick<BrainStatus, 'plan' | 'caps'>;
  const left = (ms: number) => freeWeekLine(at('free', NOW + ms), true, NOW);

  it('counts a day until it is over, and the last one to its end', () => {
    expect([7 * DAY, 7 * DAY - 1, 6 * DAY, 5 * DAY - 1, DAY + 1, DAY, 1].map(left)).toEqual([7, 7, 6, 5, 2, 1, 1]);
    expect([freeWeekLeft(5), freeWeekLeft(2), freeWeekLeft(1)]).toEqual(['5 days left', '2 days left', 'Last day']);
  });

  it('says nothing once the week is over, or on a paid plan', () => {
    expect([left(0), left(-DAY)]).toEqual([null, null]);
    expect(freeWeekLine(at('pro', null), false, NOW)).toBeNull();
    expect(freeWeekLine(at('pro', NOW + DAY), true, NOW)).toBeNull();
  });

  it('keeps its place for someone with no plan until the week is read or begins, and for nobody else', () => {
    for (const s of [null, at('free', null)]) expect([freeWeekLine(s, true, NOW), freeWeekLine(s, false, NOW)]).toEqual(['coming', null]);
  });

  it('is said in every language', () => {
    addTranslations(TRANSLATIONS);
    try {
      for (const { code } of LOCALES.filter((l) => l.code !== 'en')) {
        setLocale(code, false);
        expect(freeWeekLeft(5), code).toContain('5');
        for (const days of [5, 1]) expect(freeWeekLeft(days), code).not.toMatch(/days? left|Last day|shared\.|\{/);
      }
    } finally { setLocale('en', false); }
  });
});

describe('a picked plan’s figure', () => {
  it('has what it is of under it', () => {
    const gives = (credits: number) => ({ credits, computers: 2 });
    const catalog = { ...CATALOG, plans: CATALOG.plans.filter((p) => p.id !== 'max').map((p, i) => ({ ...p, gives: gives([200, 500, 1000][i]!) })) } as unknown as CloudCatalog;
    expect(phonePaywall(catalog, 'monthly').plans.map((p) => [p.stat, p.statSub])).toEqual([['1×', 'Usage Credits'], ['2.5×', 'Usage Credits'], ['5×', 'Usage Credits']]);
  });
});

describe('the terms under the button', () => {
  it('end in one full stop, also where the word for a month is cut short with its own', () => {
    addTranslations(TRANSLATIONS);
    try {
      for (const { code } of LOCALES) {
        setLocale(code, false);
        const terms = buyTerms(pickedPlan(phonePaywall(CATALOG, 'monthly', 0, null), 'pro'));
        expect(terms, code).toContain('$49');
        expect(terms, code).not.toContain('..');
      }
    } finally { setLocale('en', false); }
  });
});
