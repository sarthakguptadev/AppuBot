/**
 * Settings › Account, Billing and Team rendered over every mock account state (dev/mockCloud.ts): nothing throws, the
 * computer is never called "Cloud" by name, Free comes first among the plans with a paid plan highlighted, and what was
 * taken out of Settings (hours, wake history, Open desktop, Its bots, Refresh) stays out.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { MockCloudState } from '../../../dev/mockCloud';

// server rendering reads a zustand store's initial state, so the pages read this one instead
const cloudState: { view: unknown; supported: boolean; loading: boolean; busy: Record<string, true> } = { view: null, supported: true, loading: false, busy: {} };
vi.mock('../../cloud/cloudAccount', async (orig) => {
  const real = await orig<typeof import('../../cloud/cloudAccount')>();
  const useCloud = Object.assign(<T,>(sel: (s: typeof cloudState) => T): T => sel(cloudState), {
    getState: () => cloudState, setState: (p: Partial<typeof cloudState>) => Object.assign(cloudState, p), subscribe: () => () => {},
  });
  return { ...real, useCloud };
});

const STATES: MockCloudState[] = ['signed-out', 'no-plan', 'sold-out', 'provisioning', 'running', 'asleep', 'waking', 'on-hold', 'past-due', 'ending', 'scheduled', 'export-only', 'failed', 'suspended', 'team-admin', 'team-member', 'team-invite', 'personal-team'];
// "cloud computer" only as a name ("your cloud computer"): the plan cards say the site's "…on a cloud computer"
const GONE = /Awake this month|What woke it|Open desktop|Its bots|Show This|Refresh|AppuBot Cloud|(?:[Yy]our|[Tt]he|[Yy]our team’s) cloud computer|Cloud computer|Settings › Cloud/;
/** the page's words: no tags, no stylesheet (the plan cards carry the site's CSS) */
const words = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ');

describe('account pages', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }; });
  const { mockCloudView } = await import('../../../dev/mockCloud');
  const { AccountSection } = await import('./Account');
  const { BillingView: BillingSection } = await import('../../billing/Billing');
  const { PlansBody } = await import('../../billing/Plans');
  const { billingPlans, plansFor } = await import('../../billing/billingRoute');
  const { TeamSection } = await import('./Team');
  const render = (state: MockCloudState, page: () => unknown): string => {
    Object.assign(cloudState, { view: mockCloudView(state), supported: true, busy: {} });
    return renderToStaticMarkup(createElement(page as never));
  };

  for (const state of STATES) {
    it(`renders ${state}`, () => {
      for (const page of [AccountSection, BillingSection, TeamSection]) {
        const html = words(render(state, page));
        expect(html, `${state} ${page.name}`).not.toMatch(GONE);
        if (page !== TeamSection) expect(html, `${state} ${page.name} rendered`).toMatch(/This (Mac|PC|computer)|Your plan/);
      }
    });
  }

  it('on Free with bots in the cloud itself: Billing and Account name it, and nothing says its bots stop with this computer', () => {
    Object.assign(cloudState, { view: { ...mockCloudView('no-plan'), brain: true, brainWire: true, computer: undefined, teams: [] }, supported: true, busy: {} });
    const page = (p: unknown) => words(renderToStaticMarkup(createElement(p as never)));
    const billing = page(BillingSection);
    expect(billing).toMatch(/Free\s+This (Mac|PC|computer)\s+AppuBot Cloud/);
    expect(billing).not.toMatch(/is awake|Your own AppuBot computer/);
    expect(page(AccountSection)).toMatch(/AppuBot Cloud\s+Free/);
  });

  it('the people on a plan whose bots run in the cloud itself: under that cloud’s name', () => {
    const view = mockCloudView('team-admin') as { account: { id: string }; teams: { team: object }[] };
    const mine = { ...view.teams[0]!, team: { ...view.teams[0]!.team, id: view.account.id, name: 'Sam', workspace: true } };
    const at = (v: object) => { Object.assign(cloudState, { view: { ...view, teams: [mine], ...v }, supported: true, busy: {} }); return words(renderToStaticMarkup(createElement(TeamSection))); };
    expect(at({ brain: true, brainWire: true, computer: undefined })).toContain('AppuBot Cloud');
    expect(at({})).toMatch(/Cloud Computer/);
  });

  it('Billing: no plan opens the Plans screen, with the site-style cards, the ones one can buy, Pro highlighted, Max no longer offered', () => {
    // the mock keeps one team for the whole run: no plan and no team here
    Object.assign(cloudState, { view: { ...mockCloudView('no-plan'), teams: [] }, supported: true, busy: {} });
    expect(plansFor(cloudState.view as never, billingPlans(cloudState.view as never)!)).toEqual({ kind: 'buy' });
    const free = renderToStaticMarkup(createElement(PlansBody, { shown: { kind: 'buy' }, onDone: () => {} }));
    const order = ['Starter plan', 'Pro plan', 'Ultra plan'].map((n) => free.indexOf(`aria-label="${n}"`));
    expect(order.every((i, k) => i >= 0 && (k === 0 || i > order[k - 1]!))).toBe(true);
    expect(free).not.toContain('aria-label="Free plan"');
    expect(free).not.toContain('aria-label="Max plan"');
    expect(free).toContain('Most popular');
    expect(free).toContain('Everything in Starter, and:');
    expect(free).toContain('of Claude a month included');
    expect(free).toContain('2 months free');
    expect(free).not.toContain('Start a team');
    expect(free).not.toContain('Cancel plan');
  });

  it('Billing: each plan is a card with its tile, status, one action and its facts; no cards until asked', () => {
    const raw = render('personal-team', BillingSection);
    const paid = raw.replace(/<[^>]+>/g, ' ');
    expect(paid).toContain('Your plans');
    expect(paid).toMatch(/My Cloud Computer\s+Pro\s+Active/);
    expect(raw).not.toMatch(/alt="AppuBot"/); // a cloud tile on the person's own computer, not the app icon
    expect(paid).toContain('Acme');
    expect(paid).toContain('Change plan');
    expect(paid).toMatch(/\$49 \/ month/);
    expect(paid).toMatch(/\$49 \+ \d extra seats × \$20/);
    expect(paid).toMatch(/\d of \d used/);
    // how much of a plan is used is on the Usage page only
    expect(paid).not.toMatch(/\$\d+ of \$\d+ used/);
    expect(paid).toContain('Payment method');
    expect(paid).toContain('Invoices and receipts');
    expect(paid).toContain('Acme’s payments');
    // Work plans aren't sold: no way to start a team from Billing
    expect(paid).not.toContain('Start another team');
    // Cancel plan lives only in a plan card's ⋯ menu (closed here), no link at the bottom
    expect(paid).not.toContain('Cancel plan');
    expect(paid).not.toContain('Most popular');
    // a member sees the team without money actions
    const v = mockCloudView('team-admin');
    Object.assign(cloudState, { view: { ...v, teams: v.teams!.map((t) => ({ ...t, team: { ...t.team, role: 'member' as const, canManage: false } })) } });
    const member = renderToStaticMarkup(createElement(BillingSection)).replace(/<[^>]+>/g, ' ');
    expect(member).toContain('its admins handle the plan and billing');
    expect(member).toContain('Open Team');
    expect(member).not.toContain('Acme’s payments');
    expect(member).toContain('Your own AppuBot computer');
    expect(member).not.toContain('Most popular');
  });

  it('Billing: a failed payment, an ending plan and an invite each show their fix', () => {
    const due = render('past-due', BillingSection).replace(/<[^>]+>/g, ' ');
    expect(due).toContain('Payment failed');
    expect(due).toContain('Update card');
    expect(due).not.toContain('Save $');
    const ending = render('ending', BillingSection).replace(/<[^>]+>/g, ' ');
    expect(ending).toContain('Ending');
    expect(ending).toContain('Keep my plan');
    expect(ending).not.toContain('Cancel plan');
    const invite = render('team-invite', BillingSection).replace(/<[^>]+>/g, ' ');
    expect(invite).toMatch(/invited you to Acme/);
    expect(invite).toContain('Join Acme');
  });

  it('Account: the computers with their state, Manage only where it can be fixed', () => {
    const html = render('personal-team', AccountSection);
    expect(html).toContain('My Cloud Computer');
    expect(html).not.toContain('Download my bots');
    expect(html).toContain('Awake');
    expect(html).toContain('Acme');
    expect(html).toMatch(/This (Mac|PC|computer)/);
    // people can't delete their account themselves: no link, no row
    expect(html).not.toContain('Delete account');
    expect(html).not.toContain('Delete…');
  });

  it('Account: no choice of where bots work; this computer always runs its bots', () => {
    for (const state of STATES) {
      const html = render(state, AccountSection);
      expect(html, state).not.toContain('Where your bots work');
      expect(html, state).not.toContain('Only in the cloud');
    }
    expect(render('running', AccountSection).replace(/<[^>]+>/g, ' ')).toMatch(/Free · bots here work while it’s awake/);
  });

  it('Team: people, AI sign-ins for admins, the plan line', () => {
    const admin = render('team-admin', TeamSection);
    expect(admin).toContain('People');
    expect(admin).toContain('AI sign-ins');
    expect(admin).toContain('Invite people');
    expect(admin).toContain('Change seats');
    expect(admin).toContain('Danger zone');
    expect(admin).toContain('Cancel team plan');
    expect(admin).toContain('Pending');
    expect(admin).toContain('role="radiogroup"');
    // a member: the same team, read-only (the mock keeps one team for the whole run)
    const v = mockCloudView('team-admin');
    const asMember = { ...v, teams: v.teams!.map((t) => ({ ...t, team: { ...t.team, role: 'member' as const, canManage: false } })) };
    Object.assign(cloudState, { view: asMember });
    const member = renderToStaticMarkup(createElement(TeamSection));
    expect(member).not.toContain('Invite people');
    expect(member).not.toContain('Change seats');
    expect(member).not.toContain('Cancel team plan');
    expect(member).toContain('Leave team');
    expect(member).toContain('An admin chooses this for the team.');
  });
});
