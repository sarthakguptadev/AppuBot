/**
 * Billing as a popup of its own: every way to Billing opens it (Settings' Billing row, the command palette and Settings'
 * search through `ui.openSettings`, main's old Cloud page, the rail's +, the account menu's Upgrade plan, the sidebar's
 * promo card), Settings staying on its page beneath; and in it the plan cards, laid out as the site's /pricing, start a
 * trial, change a plan and manage billing through the same calls as before.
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

describe('the Billing popup', async () => {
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
    ui.closeBilling();
    ui.closeSettings();
    for (const f of Object.values(calls)) f.mockClear();
  });

  describe('opens from every way to Billing', () => {
    it("Settings' Billing row, the command palette and search open the popup over the page Settings shows", () => {
      ui.openSettings('voice');
      ui.openSettings('billing');
      expect([getState().settingsSection, getState().billingOpen, getState().billingTarget]).toEqual(['voice', true, null]);
      ui.closeBilling();
      ui.openSettings('billing', settingAnchorId(BILLING_PLAN_TITLE));
      expect([getState().settingsSection, getState().billingOpen, getState().billingTarget]).toEqual(['voice', true, settingAnchorId(BILLING_PLAN_TITLE)]);
    });

    it("main's old Cloud page (after a sign-in or a checkout) opens it with Settings closed", () => {
      ui.openSettings('cloud');
      expect([getState().settingsSection, getState().billingOpen]).toEqual([null, true]);
    });

    it('another Settings page asked for from inside it closes it', () => {
      ui.openBilling();
      ui.openSettings('team');
      expect([getState().settingsSection, getState().billingOpen]).toEqual(['team', false]);
    });

    it("the rail's + opens it at the plan cards, on Personal", async () => {
      paywallStart.kind = 'work';
      const { addCloudComputer } = await import('../cloud/computers');
      addCloudComputer();
      expect([getState().settingsSection, getState().billingOpen, getState().billingTarget, paywallStart.kind]).toEqual([null, true, settingAnchorId(BILLING_PLANS_TITLE), 'personal']);
    });

    it("the account menu's Upgrade plan opens it at the plan cards", async () => {
      cloudState.view = await mockView('no-plan');
      const { Rail } = await import('../../components/layout/Rail');
      draw(createElement(Rail));
      const upgrade = menus.flat().find((r): r is Exclude<Row, 'separator'> => r !== 'separator' && r.label === 'Upgrade plan');
      expect(upgrade).toBeDefined();
      upgrade!.onSelect();
      // the account's mock reset the modules: the rail's store is the one imported after it
      const { getState } = await import('../../lib/store');
      expect([getState().settingsSection, getState().billingOpen, getState().billingTarget]).toEqual([null, true, settingAnchorId(BILLING_PLANS_TITLE)]);
    });

    it("the promo card's Try 3 days for $1 opens it", async () => {
      cloudState.view = { ...(await mockView('no-plan')), teams: [] };
      const { CloudPromoCard } = await import('../cloud/CloudPromoCard');
      draw(createElement(CloudPromoCard));
      find(/Try 3 days for \$1/).click();
      const { getState } = await import('../../lib/store');
      expect(getState().billingOpen).toBe(true);
    });

    it('no screen asks Settings for a Billing page any more', async () => {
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

    it('on Free: the site-style cards lead (whole row, no one-row squeeze), and a card starts its trial at checkout', async () => {
      cloudState.view = { ...(await mockView('no-plan')), teams: [] };
      const html = draw(createElement(BillingView));
      expect(html).toContain('class="pw"');
      expect(html).not.toContain('class="pw" data-row');
      expect(html).toContain('data-cols="4"');
      expect(html.indexOf('aria-label="Free plan"')).toBeLessThan(html.indexOf(`id="${settingAnchorId(BILLING_PLAN_TITLE)}"`));
      const pro = find(/Start 3-day trial for \$1.*Pro|Pro.*Start 3-day trial for \$1/);
      pro.click();
      expect(calls.buyCloud).toHaveBeenCalledWith('pro', 'monthly', undefined, '');
    });

    it('on a paid plan: its cards are open under it with the plan marked, and another one previews the change first', async () => {
      cloudState.view = { ...(await mockView('running')), teams: [] };
      const html = draw(createElement(BillingView));
      expect(html).toContain('id="billing-chooser"');
      expect(html).toContain('Current plan');
      expect(html).not.toContain('class="pw" data-row');
      expect(find(/^Your plan$/).disabled).toBe(true);
      find(/Upgrade to Ultra/).click();
      expect(calls.previewPlanChange).toHaveBeenCalledWith('ultra', 'monthly', undefined, undefined);
      expect(calls.buyCloud).not.toHaveBeenCalled();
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

    it("a payment to fix keeps the cards closed and offers the fix (a plan can't change until it's settled)", async () => {
      cloudState.view = { ...(await mockView('past-due')), teams: [] };
      const html = draw(createElement(BillingView));
      expect(html).not.toContain('id="billing-chooser"');
      find(/^Update card$/).click();
      expect(calls.openBilling).toHaveBeenCalled();
    });

    it("a team admin's plan offers Change plan", async () => {
      cloudState.view = await mockView('team-admin');
      draw(createElement(BillingView));
      expect(find(/^Change plan$/)).toBeDefined();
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
