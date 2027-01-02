/**
 * Billing as a page of Settings (its list, the command palette and Settings' search through `ui.openSettings`, main's old
 * Cloud page), or the Plans screen where it has nothing but plans, and the full-window Plans screen every way to buy or change a
 * plan opens (the rail's +, the account menu's Upgrade plan, the sidebar's promo card, the cloud's
 * notices, Add a computer, a team's seats, Billing's own Change plan and See plans). In it the plan cards, laid out as the
 * site's /pricing, start a trial, change a plan and manage billing through the same calls as before.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const cloudState: { view: unknown; supported: boolean; loading: boolean; loaded: boolean; busy: Record<string, true> } = { view: null, supported: true, loading: false, loaded: true, busy: {} };
const calls = vi.hoisted(() => ({
  buyCloud: vi.fn(async () => true),
  previewPlanChange: vi.fn(async () => null),
  changePlan: vi.fn(async () => true),
  openBilling: vi.fn(async () => undefined),
}));
vi.mock('../cloud/cloudAccount', async (orig) => {
  const real = await orig<typeof import('../cloud/cloudAccount')>();
  const useCloud = Object.assign(<T,>(sel: (s: typeof cloudState) => T): T => sel(cloudState), {
    getState: () => cloudState, setState: (p: Partial<typeof cloudState>) => Object.assign(cloudState, p), subscribe: () => () => {},
  });
  return { ...real, useCloud, ...calls };
});

// the menus drawn open, so their rows can be picked as a click would
type Row = { label: string; onSelect: () => void } | 'separator';
const menus: Row[][] = [];
vi.mock('../../components/ui', async (orig) => {
  const real = await orig<typeof import('../../components/ui')>();
  const { createElement: h } = await import('react');
  return {
    ...real,
    Menu: ({ items }: { items: Row[]; trigger: (p: Record<string, unknown>) => ReactNode }) => {
      menus.push(items);
      return h('ul', null, items.map((i, n) => (i === 'separator' ? h('hr', { key: n }) : h('li', { key: n }, i.label))));
    },
  };
});

// every element drawn with a click handler, by its accessible name (aria-label, else its text), so a test can click it
type Clickable = { name: string; disabled: boolean; click: () => void };
const clickables: Clickable[] = [];
const text = (n: unknown): string => (typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : n && typeof n === 'object' && 'props' in n ? text((n as { props: { children?: unknown } }).props.children) : '');
const note = (props: Record<string, unknown> | null) => {
  if (props && typeof props.onClick === 'function') {
    clickables.push({ name: String(props['aria-label'] ?? text(props.children)).trim(), disabled: !!props.disabled, click: props.onClick as () => void });
  }
};
vi.mock('react/jsx-dev-runtime', async (orig) => {
  const real = await orig<typeof import('react/jsx-dev-runtime')>();
  return { ...real, jsxDEV: (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => { note(props); return (real.jsxDEV as (...a: unknown[]) => unknown)(type, props, ...rest); } };
});
vi.mock('react/jsx-runtime', async (orig) => {
  const real = await orig<typeof import('react/jsx-runtime')>();
  const wrap = (f: (...a: unknown[]) => unknown) => (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => { note(props); return f(type, props, ...rest); };
  return { ...real, jsx: wrap(real.jsx as never), jsxs: wrap(real.jsxs as never) };
});

const find = (name: RegExp): Clickable => {
  const hit = clickables.find((c) => name.test(c.name));
  if (!hit) throw new Error(`nothing to click named ${name}: ${clickables.map((c) => c.name).join(' | ')}`);
  return hit;
};

describe('Billing', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } }; });
  const { getState, ui } = await import('../../lib/store');
  const { paywallStart } = await import('../cloud/cloudAccount');
  const { BILLING_PLAN_TITLE, BILLING_PLANS_TITLE, settingAnchorId } = await import('../settings/nav');
  /** a fresh mock account (the mock keeps its team between calls) */
  const mockView = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0]) => {
    vi.resetModules();
    return (await import('../../dev/mockCloud')).mockCloudView(state);
  };
  const draw = (el: Parameters<typeof renderToStaticMarkup>[0]): string => {
    clickables.length = 0;
    menus.length = 0;
    return renderToStaticMarkup(el);
  };
  beforeEach(() => {
    cloudState.view = null;
    ui.closePlans();
    ui.closeSettings();
    for (const f of Object.values(calls)) f.mockClear();
  });

  describe('opens from every way to Billing', () => {
    /** a mock account that keeps the modules (and this store) as they are */
    const sameView = async (state: Parameters<typeof mockView>[0]) => (await import('../../dev/mockCloud')).mockCloudView(state);

    it("Settings' Billing row, the command palette and search open its page, at the place they name", async () => {
      cloudState.view = { ...(await sameView('running')), teams: [] };
      ui.openSettings('voice');
      ui.openSettings('billing');
      expect([getState().settingsSection, getState().settingsTarget, getState().settingsList]).toEqual(['billing', null, false]);
      ui.openSettings('billing', settingAnchorId(BILLING_PLAN_TITLE));
      expect([getState().settingsSection, getState().settingsTarget]).toEqual(['billing', settingAnchorId(BILLING_PLAN_TITLE)]);
    });

    it('with nothing but plans in it, the Plans screen opens over what Settings shows', async () => {
      cloudState.view = { ...(await sameView('no-plan')), teams: [] };
      ui.openSettings('voice');
      ui.openBilling();
      expect([getState().settingsSection, getState().plans]).toEqual(['voice', { kind: 'auto', billing: true }]);
      ui.closePlans();
      expect(getState().settingsSection).toBe('voice');
    });

    it('while the account loads it opens its page, and stays there without a plan', async () => {
      ui.openBilling();
      expect([getState().settingsSection, getState().plans]).toEqual(['billing', null]);
      cloudState.view = { ...(await sameView('no-plan')), teams: [] };
      expect([getState().settingsSection, getState().plans]).toEqual(['billing', null]);
      const { BillingView } = await import('./Billing');
      draw(createElement(BillingView));
      expect(clickables.some((c) => c.name === 'See plans')).toBe(true);
    });

    it("main's old Cloud page (after a sign-in or a checkout) opens it with Settings closed", () => {
      ui.openSettings('cloud');
      expect([getState().settingsSection, getState().plans]).toEqual(['billing', null]);
    });

    it('another Settings page asked for from inside it takes its place', () => {
      ui.openBilling();
      ui.openSettings('team');
      expect([getState().settingsSection, getState().settingsTarget]).toEqual(['account', 'settings-part-team']);
    });

    it("the rail's + opens the Plans screen, on Personal", async () => {
      paywallStart.kind = 'work';
      const { addCloudComputer } = await import('../cloud/computers');
      addCloudComputer();
      expect([getState().settingsSection, getState().plans, paywallStart.kind]).toEqual([null, { kind: 'auto' }, 'personal']);
    });

    it("the account menu's Upgrade plan opens the Plans screen", async () => {
      cloudState.view = await mockView('no-plan');
      const { Rail } = await import('../../components/layout/Rail');
      draw(createElement(Rail));
      const upgrade = menus.flat().find((r): r is Exclude<Row, 'separator'> => r !== 'separator' && r.label === 'Upgrade plan');
      expect(upgrade).toBeDefined();
      upgrade!.onSelect();
      // the account's mock reset the modules: the rail's store is the one imported after it
      const { getState } = await import('../../lib/store');
      expect([getState().settingsSection, getState().plans]).toEqual([null, { kind: 'auto' }]);
    });

    it("a team admin's Upgrade plan opens the Plans screen on their team's plan", async () => {
      cloudState.view = await mockView('team-admin');
      const { Rail } = await import('../../components/layout/Rail');
      draw(createElement(Rail));
      menus.flat().find((r): r is Exclude<Row, 'separator'> => r !== 'separator' && r.label === 'Upgrade plan')!.onSelect();
      const { getState } = await import('../../lib/store');
      const { plansFor } = await import('./billingRoute');
      expect(getState().plans).toEqual({ kind: 'auto', prefer: 'team' });
      expect(plansFor(cloudState.view as never, getState().plans!)).toEqual({ kind: 'team', team: 'team_acme' });
    });

    it("the promo card's Try 3 days for $1 opens the Plans screen", async () => {
      cloudState.view = { ...(await mockView('no-plan')), teams: [] };
      const { CloudPromoCard } = await import('../cloud/CloudPromoCard');
      draw(createElement(CloudPromoCard));
      find(/Try 3 days for \$1/).click();
      const { getState } = await import('../../lib/store');
      expect([getState().settingsSection, getState().plans]).toEqual([null, { kind: 'auto' }]);
    });

    it('the promo card offers the free week to someone who never had it, and no price', async () => {
      const days = { ...(await mockView('no-plan')).catalog, freeCloud: { days: 7 } };
      cloudState.view = { ...(await mockView('no-plan')), teams: [], brain: true, brainWire: true, computer: undefined, catalog: days };
      const { useBrain } = await import('../brain/brainStore');
      // drawn to a string, a store shows what it started as
      Object.assign(useBrain.getInitialState(), { view: { on: true, status: { plan: 'free', caps: { cloudEndsAt: null } } } });
      const { CloudPromoCard } = await import('../cloud/CloudPromoCard');
      const html = draw(createElement(CloudPromoCard));
      Object.assign(useBrain.getInitialState(), { view: null });
      expect(html).toContain('7 days free in the cloud. No card needed.');
      expect(html).not.toMatch(/\/mo|See plans/);
      expect(clickables.some((c) => /Get started/.test(c.name))).toBe(true);
    });

    it("Add a computer's Upgrade (a server needs a bigger plan) opens the Plans screen", async () => {
      vi.resetModules();
      const m = await import('../../dev/mockCloud');
      cloudState.view = { ...m.mockCloudView('running'), teams: [], servers: { slots: 1, used: 1 } };
      const { AddComputerCards } = await import('./AddComputer');
      const onClose = vi.fn();
      draw(createElement(AddComputerCards, { onClose, onServer: () => {} }));
      find(/^Upgrade$/).click();
      const { getState } = await import('../../lib/store');
      expect(onClose).toHaveBeenCalled();
      expect(getState().plans).toEqual({ kind: 'auto' });
    });

    it("a team's seats past its plan's open the Plans screen on that team", async () => {
      const src = (await import('node:fs')).readFileSync(new URL('../cloud/CloudTeams.tsx', import.meta.url), 'utf8');
      expect(src).not.toMatch(/ui\.openBilling\(\)\; \}\}>\{t\('(billing\.changePlan|cloud\.teams\.changeInBilling)'\)/);
      expect(src.match(/ui\.openPlans\(\{ kind: 'team', team: (team|entry\.team)\.id \}\)/g)).toHaveLength(3);
    });

    it('every screen asks for Billing by `ui.openBilling`', async () => {
      const { readdirSync, readFileSync, statSync } = await import('node:fs');
      const { join } = await import('node:path');
      const root = join(__dirname, '..', '..');
      const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
        const p = join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
      });
      const askers = walk(root).filter((f) => /openSettings\(\s*'(billing|cloud)'/.test(readFileSync(f, 'utf8')));
      expect(askers).toEqual([]);
    });
  });

  describe('the plan actions', async () => {
    const { BillingView } = await import('./Billing');
    const { PlansBody } = await import('./Plans');
    const { billingPlans, plansFor, plansToBilling } = await import('./billingRoute');

    it('on Free: Billing holds only plans, so it opens the Plans screen, where the cards stand under one title (one row, sized to be seen whole), and a card starts its trial at checkout', async () => {
      cloudState.view = { ...(await mockView('no-plan')), teams: [] };
      expect(plansFor(cloudState.view as never, billingPlans(cloudState.view as never)!)).toEqual({ kind: 'buy' });
      const html = draw(createElement(PlansBody, { shown: { kind: 'buy' }, onDone: () => {} }));
      expect(html).toContain('id="plans-title"');
      expect(html).toContain('>Choose a plan<');
      expect(html).toContain('data-center=""');
      expect(html).toContain('class="pw"');
      // no code entry: codes come as appu.bot/p/<code> links
      expect(html).not.toContain('Have a code?');
      expect(clickables.some((c) => /code/i.test(c.name))).toBe(false);
      expect(html).toContain('class="pw" data-row="" data-center="" data-fit=""');
      expect(html).toContain('data-cols="4"');
      // the trial plans' buttons read "Start for $1" (2026-12-19); Ultra's is "Choose Ultra", with no trial
      expect(clickables.some((c) => c.name === 'Choose Ultra')).toBe(true);
      const pro = find(/Start for \$1 of Pro/);
      pro.click();
      expect(calls.buyCloud).toHaveBeenCalledWith('pro', 'monthly', undefined);
    });

    it("first-run setup's plans: no code entry either, and a pick goes to checkout without one", async () => {
      cloudState.view = { ...(await mockView('no-plan')), teams: [] };
      const { PlansStep } = await import('../onboarding/PlansStep');
      const html = draw(createElement(PlansStep, { stage: { kind: 'plans', invites: [] }, onPicked: () => {}, onOwn: () => {}, onBack: () => {} }));
      expect(html).toContain('aria-label="Starter plan"');
      expect(html).not.toContain('Have a code?');
      expect(clickables.some((c) => /code/i.test(c.name))).toBe(false);
      find(/Start for \$1 of Starter/).click();
      await vi.waitFor(() => expect(calls.buyCloud).toHaveBeenCalledWith('starter', 'monthly', undefined));
    });

    it('setup says a plan is a computer only where the plans are one: with Usage Credits, a bot has one when a job needs it', async () => {
      const { PlansStep } = await import('../onboarding/PlansStep');
      const { ComputerStep } = await import('../onboarding/ComputerStep');
      const nop = (): void => undefined;
      const words = (): string => draw(createElement(PlansStep, { stage: { kind: 'plans', invites: [] }, onPicked: nop, onOwn: nop, onBack: nop }))
        + draw(createElement(ComputerStep, { stage: { kind: 'plans', invites: [] }, price: '', offered: true, onCloud: nop, onOwn: nop, onBack: nop }));
      const view = { ...(await mockView('no-plan')), teams: [] };
      cloudState.view = view;
      expect(words()).toMatch(/Pick their computer[^]*Give your bots a computer/);
      cloudState.view = { ...view, catalog: { ...view.catalog!, plans: view.catalog!.plans.map((p) => ({ ...p, gives: { credits: 500, computers: 3 } })) } };
      expect(words()).toMatch(/Choose a plan[^]*Choose where your bots work/);
      expect(words()).not.toMatch(/Pick their computer|Give your bots a computer|a computer of their own|do their work on a computer/);
    });

    it('signed out, Billing is only the plans too; Settings\' search for Plans opens them on any account', async () => {
      cloudState.view = await mockView('signed-out');
      expect(plansFor(cloudState.view as never, billingPlans(cloudState.view as never)!)).toEqual({ kind: 'buy' });
      cloudState.view = { ...(await mockView('running')), teams: [] };
      expect(billingPlans(cloudState.view as never)).toBeNull();
      expect(billingPlans(cloudState.view as never, settingAnchorId(BILLING_PLANS_TITLE))).toEqual({ kind: 'own' });
    });

    it('on a paid plan: Billing shows the plan with Change plan, which opens the Plans screen on it, the plan marked; another one previews the change first', async () => {
      cloudState.view = { ...(await mockView('running')), teams: [] };
      const billing = draw(createElement(BillingView));
      expect(billing).not.toContain('class="pw"');
      find(/^Change plan$/).click();
      expect(getState().plans).toEqual({ kind: 'own' });
      expect(plansToBilling(cloudState.view as never, getState().plans!, true)).toBe(false);
      const html = draw(createElement(PlansBody, { shown: { kind: 'own' }, onDone: () => {} }));
      expect(html).toContain('>Change your plan<');
      expect(html).toContain('Current plan');
      expect(html).toContain('class="pw" data-row="" data-center="" data-fit=""');
      expect(find(/^Your plan$/).disabled).toBe(true);
      find(/Upgrade to Ultra/).click();
      expect(calls.previewPlanChange).toHaveBeenCalledWith('ultra', 'monthly', undefined, undefined);
      expect(calls.buyCloud).not.toHaveBeenCalled();
    });

    it('the Plans screen is done once the plan picked on it is bought, and stays open to change one', async () => {
      const { plansBought } = await import('./billingRoute');
      const view = { ...(await mockView('running')), teams: [] } as never;
      expect(plansBought(true, plansFor(view, { kind: 'auto' }))).toBe(true);
      expect(plansBought(false, plansFor(view, { kind: 'auto' }))).toBe(false);
      expect(plansBought(true, { kind: 'buy' })).toBe(false);
    });

    it('a plan that ended, with no subscription left on the account, says until when its bots and files are kept', async () => {
      const base = await mockView('no-plan');
      cloudState.view = { ...base, teams: [], computer: undefined, account: { ...base.account!, status: 'ended', plan: 'starter', subscription: undefined, exportUntil: Date.now() + 86_400_000 } } as never;
      const html = draw(createElement(BillingView));
      expect(html).toMatch(/kept until .+ then deleted/);
      expect(html).toContain('Ended');
      expect(html).not.toContain('This computer');
      find(/^See plans$/).click();
      expect(getState().plans).toEqual({ kind: 'auto' });
    });

    it('Manage billing and Cancel plan open the billing page', async () => {
      cloudState.view = { ...(await mockView('running')), teams: [] };
      draw(createElement(BillingView));
      const rows = menus.flat().filter((r): r is Exclude<Row, 'separator'> => r !== 'separator');
      rows.find((r) => r.label === 'Manage billing')!.onSelect();
      expect(calls.openBilling).toHaveBeenCalledWith();
      rows.find((r) => r.label === 'Cancel plan')!.onSelect();
      expect(calls.openBilling).toHaveBeenCalledTimes(2);
    });

    it("a payment to fix offers the fix, and asking for plans opens Billing at it (a plan can't change until it's settled)", async () => {
      cloudState.view = { ...(await mockView('past-due')), teams: [] };
      const html = draw(createElement(BillingView));
      expect(html).not.toContain('class="pw"');
      expect(clickables.some((c) => c.name === 'Change plan')).toBe(false);
      expect(plansFor(cloudState.view as never, { kind: 'auto' })).toBeNull();
      expect(plansToBilling(cloudState.view as never, { kind: 'auto' }, false)).toBe(true);
      find(/^Update card$/).click();
      expect(calls.openBilling).toHaveBeenCalled();
    });

    it("a team admin's plan offers Change plan, opening the Plans screen on the team's plan", async () => {
      cloudState.view = await mockView('team-admin');
      draw(createElement(BillingView));
      find(/^Change plan$/).click();
      expect(getState().plans).toEqual({ kind: 'team', team: 'team_acme' });
      const html = draw(createElement(PlansBody, { shown: { kind: 'team', team: 'team_acme' }, onDone: () => {} }));
      expect(html).toContain('>Change Acme’s plan<');
    });

    it("a team member with no plan of their own gets See plans, opening the Plans screen to buy one", async () => {
      cloudState.view = await mockView('team-member');
      draw(createElement(BillingView));
      find(/^See plans$/).click();
      expect(getState().plans).toEqual({ kind: 'auto' });
      expect(plansFor(cloudState.view as never, { kind: 'auto' })).toEqual({ kind: 'buy' });
    });

    describe("more computers of the person's own", async () => {
      const { planCardTarget } = await import('../settings/nav');
      type Mock = import('../../dev/mockCloud').MockComputer;
      const withComputers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], list: Partial<Mock>[]) => {
        vi.resetModules();
        const m = await import('../../dev/mockCloud');
        return { ...m.mockCloudView(state), computers: list.map((c, i) => m.mockComputerView({ id: `ws_${i + 1}`, name: `Box ${i + 1}`, plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true, ...c })) };
      };
      const rowsOf = (menu: Row[]) => menu.filter((r): r is Exclude<Row, 'separator'> => r !== 'separator');

      it('gives each a card of its own after the first and before a team\'s, with its name, plan and anchor', async () => {
        cloudState.view = { ...(await withComputers('personal-team', [{ name: 'Research' }, { name: 'Client work', plan: 'ultra', interval: 'yearly' }])), computers: undefined };
        const before = draw(createElement(BillingView));
        cloudState.view = await withComputers('personal-team', [{ name: 'Research' }, { name: 'Client work', plan: 'ultra', interval: 'yearly' }]);
        const html = draw(createElement(BillingView));
        const at = (id: string) => html.indexOf(`id="${id}"`);
        expect(at(planCardTarget())).toBeGreaterThan(-1);
        expect(at(planCardTarget())).toBeLessThan(at(planCardTarget('c:ws_1')));
        expect(at(planCardTarget('c:ws_1'))).toBeLessThan(at(planCardTarget('c:ws_2')));
        expect(at(planCardTarget('c:ws_2'))).toBeLessThan(at(planCardTarget('team_acme')));
        const card = html.slice(at(planCardTarget('c:ws_2')), at(planCardTarget('team_acme')));
        expect(card).toContain('Client work');
        expect(card).toContain('Ultra');
        expect(card).toContain('Yearly');
        expect(card).toContain('Change plan');
        // nothing of them is drawn for an account that lists none
        expect(before).not.toContain(planCardTarget('c:ws_1'));
        expect(before).not.toContain('Research');
      });

      it('Manage billing, Cancel plan and Switch to yearly act on that computer alone', async () => {
        cloudState.view = { ...(await withComputers('running', [{ name: 'Research' }])), teams: [] };
        draw(createElement(BillingView));
        const mine = menus.find((m) => rowsOf(m).some((r) => r.label === 'Manage billing'))!;
        const its = menus.filter((m) => rowsOf(m).some((r) => r.label === 'Manage billing'))[1]!;
        expect(its).not.toBe(mine);
        rowsOf(its).find((r) => r.label === 'Manage billing')!.onSelect();
        expect(calls.openBilling).toHaveBeenLastCalledWith('c:ws_1');
        rowsOf(its).find((r) => r.label === 'Cancel plan')!.onSelect();
        expect(calls.openBilling).toHaveBeenCalledTimes(2);
        expect(calls.openBilling).toHaveBeenLastCalledWith('c:ws_1');
        rowsOf(its).find((r) => /yearly/i.test(r.label))!.onSelect();
        expect(calls.previewPlanChange).toHaveBeenLastCalledWith('starter', 'yearly', 'c:ws_1');
        // the first computer's own menu still names nothing
        rowsOf(mine).find((r) => r.label === 'Manage billing')!.onSelect();
        expect(calls.openBilling).toHaveBeenLastCalledWith();
      });

      it('a payment to fix on one opens its own billing page', async () => {
        cloudState.view = { ...(await withComputers('running', [{ phase: 'past-due' }])), teams: [] };
        draw(createElement(BillingView));
        find(/^Update card$/).click();
        expect(calls.openBilling).toHaveBeenLastCalledWith('c:ws_1');
      });

      it('offers Add a computer beside the title while one more may be added, and it opens the dialog', async () => {
        cloudState.view = { ...(await withComputers('running', [{}])), teams: [] };
        draw(createElement(BillingView));
        find(/^Add a computer$/).click();
        expect(getState().modal).toEqual({ kind: 'add-computer' });
        ui.closeModal();
        cloudState.view = { ...(await withComputers('running', [{}, {}, {}, {}, {}])), teams: [] };
        expect(draw(createElement(BillingView))).not.toContain('Add a computer');
        cloudState.view = { ...(await withComputers('on-hold', [{}])), teams: [] };
        expect(draw(createElement(BillingView))).not.toContain('Add a computer');
      });

      it('is Billing as it was while the account lists none', async () => {
        cloudState.view = { ...(await mockView('running')), teams: [] };
        const html = draw(createElement(BillingView));
        expect(html).not.toContain('Add a computer');
        expect(html).not.toContain('plan-card-c:');
        expect(html).toContain(`>${BILLING_PLAN_TITLE}<`);
        expect(menus.filter((m) => rowsOf(m).some((r) => r.label === 'Manage billing'))).toHaveLength(1);
      });
    });
  });

  describe('the Add a computer cards', async () => {
    const { PlanCards, usePlanChoice } = await import('../cloud/Paywall');
    const picked = vi.fn();
    const Cards = ({ view }: { view: import('@appubot/protocol').CloudAccountView }) => createElement(PlanCards, { view, choice: usePlanChoice({ kind: 'personal' }), layout: 'site', mode: 'add', onPick: picked });

    it('are Billing\'s own for the personal plans, each button adding that plan, with no trial, Free card or people', async () => {
      const view = await mockView('running');
      expect(view.catalog?.trialDays).toBeGreaterThan(0);
      const html = draw(createElement(Cards, { view }));
      expect(html).toContain('class="pw"');
      expect(html).not.toContain('class="pw" data-row');
      expect(clickables.filter((c) => /^Add /.test(c.name)).map((c) => [c.name, c.disabled])).toEqual([['Add Starter', false], ['Add Pro', false], ['Add Ultra', false]]);
      expect(html).not.toMatch(/trial/i);
      expect(html).not.toContain('aria-label="Free plan"');
      expect(html).not.toContain('Current plan');
      expect(html).toContain('Yearly');
      find(/^Add Pro$/).click();
      expect(picked).toHaveBeenCalledWith(expect.objectContaining({ id: 'pro' }), 'monthly', expect.anything());
    });
  });
});
