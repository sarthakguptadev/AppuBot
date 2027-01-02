// @vitest-environment happy-dom
/**
 * Choose a plan in a phone's browser (PhonePlans.tsx): the plans as rows to pick from, one button for the one picked,
 * the person's own plan marked while changing it, and no Free card there or on the cards of a wide window. And the free
 * week's days above the list of bots (FreeWeekLine.tsx), which open it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';

const cloudState: { view: unknown; supported: boolean; loading: boolean; loaded: boolean; busy: Record<string, true> } = { view: null, supported: true, loading: false, loaded: true, busy: {} };
const calls = vi.hoisted(() => ({
  buyCloud: vi.fn(async () => undefined),
  previewPlanChange: vi.fn(async () => ({ when: 'period-end', effectiveAt: Date.now() + 5 * 864e5 })),
  loadCloud: vi.fn(async () => null),
}));
vi.mock('../cloud/cloudAccount', async (orig) => {
  const real = await orig<typeof import('../cloud/cloudAccount')>();
  const useCloud = Object.assign(<T,>(sel: (s: typeof cloudState) => T): T => sel(cloudState), {
    getState: () => cloudState, setState: (p: Partial<typeof cloudState>) => Object.assign(cloudState, p), subscribe: () => () => {},
  });
  return { ...real, useCloud, ...calls };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

const { mockCloudView } = await import('../../dev/mockCloud');
const { PlansHost } = await import('./Plans');
const { FreeWeekLine } = await import('../brain/FreeWeekLine');
const { useWebBrainStatus } = await import('../brain/webBrainStatus');
const { useCloudLink } = await import('../cloud/cloudClient');
const { setState, ui } = await import('../../lib/store');

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  cloudState.view = { ...mockCloudView('no-plan'), teams: [], brain: true };
});
afterEach(() => {
  act(() => { ui.closePlans(); root.unmount(); });
  setState({ narrow: false });
  useWebBrainStatus.setState({ status: null });
  useCloudLink.setState({ computer: 'local' });
  document.body.innerHTML = '';
  for (const f of Object.values(calls)) f.mockClear();
});
const show = (...what: Parameters<typeof createElement>[0][]) => act(() => root.render(createElement(Fragment, null, ...what.map((w, key) => createElement(w, { key })))));
const screen = () => document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="plans-title"]');
const open = async (narrow: boolean) => {
  setState({ narrow });
  show(PlansHost);
  act(() => ui.openPlans());
  await vi.waitFor(() => expect(screen()).not.toBeNull());
  return screen()!;
};
const rows = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('.squircle[role="radio"]')];
const button = (el: ParentNode, name: string) => [...el.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent) === name);
const click = async (el: Element | undefined) => { await act(async () => { (el as HTMLElement).click(); }); };

describe('Choose a plan in a phone’s browser', () => {
  it('shows the plans one can buy as rows, one open, and buys the one picked', async () => {
    const el = await open(true);
    expect(el.querySelector('.pw')).toBeNull();
    expect(rows(el).map((r) => r.getAttribute('aria-label')!.split(',')[0])).toEqual(['Starter', 'Pro', 'Ultra']);
    expect(rows(el).map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false']);
    await click(rows(el)[2]);
    expect(rows(el).map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    await click(button(el, 'Get Ultra'));
    expect(calls.buyCloud).toHaveBeenCalledWith('ultra', 'monthly', undefined);
  });

  it('marks the person’s own plan, which can’t be picked, and asks before another', async () => {
    cloudState.view = { ...mockCloudView('running'), teams: [] };
    const el = await open(true);
    expect((button(el, 'Your plan') as HTMLButtonElement).disabled).toBe(true);
    const other = rows(el).find((r) => r.getAttribute('aria-checked') === 'false')!;
    await click(other);
    await click([...el.querySelectorAll('button')].find((b) => /^(Upgrade|Downgrade) to /.test(b.textContent ?? '')));
    expect(calls.previewPlanChange).toHaveBeenCalledTimes(1);
    expect(calls.buyCloud).not.toHaveBeenCalled();
  });

  it('closes with its ✕', async () => {
    await click(button(await open(true), 'Close'));
    await vi.waitFor(() => expect(screen()).toBeNull(), { timeout: 3000 });
  });
});

describe('the plan cards of a wide window', () => {
  it('are the plans one can buy, without Free', async () => {
    const el = await open(false);
    expect([...el.querySelectorAll('.pw-cell h3')].map((h) => h.textContent)).toEqual(['Starter', 'Pro', 'Ultra']);
    expect(el.querySelector('.pw-cols')!.getAttribute('data-cols')).toBe('3');
  });

  it('are one row sized to be seen whole, to buy and to change, with the way to ask for more under them', async () => {
    for (const state of ['no-plan', 'running'] as const) {
      cloudState.view = { ...mockCloudView(state), teams: [] };
      const cards = (await open(false)).querySelector<HTMLElement>('.pw')!;
      expect([cards.dataset.row, cards.dataset.fit], state).toEqual(['', '']);
      expect(button(cards, 'Contact us'), state).toBeTruthy();
      act(() => ui.closePlans());
      await vi.waitFor(() => expect(screen()).toBeNull(), { timeout: 3000 });
    }
  });
});

describe('the free week above the list of bots', () => {
  const week = (plan: string, cloudEndsAt: number | null) => act(() => useWebBrainStatus.setState({ status: { enabled: true, plan, caps: { cloudEndsAt } } as never }));
  const line = () => host.querySelector<HTMLElement>('[data-free-week]');

  it('keeps its place, says the days, and opens the plans', async () => {
    useCloudLink.setState({ computer: 'cloud' });
    show(FreeWeekLine);
    expect([line()!.dataset.freeWeek, line()!.textContent]).toEqual(['coming', '']);
    const height = /\bh-\d+\b/.exec(line()!.className)![0];
    week('free', Date.now() + 4.5 * 864e5);
    expect(line()!.textContent).toBe('5 days left · See plans');
    expect(line()!.className).toContain(height);
    await click(line()!.querySelector('button')!);
    const { getState } = await import('../../lib/store');
    expect(getState().plans).toEqual({ kind: 'auto' });
  });

  it('says the last day, and goes with the week or a plan', () => {
    show(FreeWeekLine);
    week('free', Date.now() + 3_600_000);
    expect(line()!.textContent).toBe('Last day · See plans');
    week('free', Date.now() - 60_000);
    expect(line()).toBeNull();
    week('pro', null);
    expect(line()).toBeNull();
  });
});
