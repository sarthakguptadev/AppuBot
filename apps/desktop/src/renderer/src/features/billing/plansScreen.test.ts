// @vitest-environment happy-dom
/**
 * The Plans screen on screen: it takes the whole window over what was there, closes with its × and with Esc back to it
 * (Billing when it was opened from Billing's Change plan; everything when Billing was only the plans), keeps the window's
 * own buttons clear, and a change's confirm dialog over it takes Esc first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { serverSlot } from '@appubot/chat-core';

const cloudState: { view: unknown; supported: boolean; loading: boolean; loaded: boolean; busy: Record<string, true> } = { view: null, supported: true, loading: false, loaded: true, busy: {} };
const calls = vi.hoisted(() => ({
  buyCloud: vi.fn(async () => true),
  previewPlanChange: vi.fn(async () => ({ when: 'period-end', effectiveAt: Date.now() + 5 * 864e5 })),
  changePlan: vi.fn(async () => true),
  openBilling: vi.fn(async () => undefined),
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
// motion's own frame loop draws the fades here: happy-dom's Web Animations reject when one is stopped midway
for (const proto of [Element.prototype, HTMLElement.prototype]) delete (proto as { animate?: unknown }).animate;

const { mockCloudView, mockServerView } = await import('../../dev/mockCloud');
const { PlansHost } = await import('./Plans');
const { SettingsModal } = await import('../settings/SettingsView');
const { getState, ui } = await import('../../lib/store');
const { addCloudComputer } = await import('../cloud/computers');
const { BILLING_PLANS_TITLE, settingAnchorId } = await import('../settings/nav');
const { useCloudLink } = await import('../cloud/cloudClient');
const { CloudStateNotice } = await import('../cloud/CloudStateNotice');

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(createElement(Fragment, null, createElement(SettingsModal), createElement(PlansHost))));
});
afterEach(() => {
  act(() => { ui.closePlans(); ui.closeSettings(); });
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  for (const f of Object.values(calls)) f.mockClear();
});

const screen = () => document.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="plans-title"]');
const billing = () => [...document.querySelectorAll<HTMLElement>('.settings-sheet')].find((d) => d.querySelector('h1')?.textContent === 'Billing') ?? null;
const press = (key: string, on: EventTarget = window) => act(() => { on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); });
const click = (el: Element | null | undefined) => act(() => { (el as HTMLElement).click(); });
const button = (name: RegExp, within: ParentNode = document) => [...within.querySelectorAll('button')].find((b) => name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''));
const gone = () => vi.waitFor(() => expect(screen()).toBeNull(), { timeout: 3000 });
const shown = () => vi.waitFor(() => expect(screen()).not.toBeNull(), { timeout: 3000 });

describe('the Plans screen', () => {
  it('covers the whole window, its top a drag strip with the × clear of the window buttons', async () => {
    cloudState.view = { ...mockCloudView('no-plan'), teams: [] };
    act(() => ui.openPlans());
    await shown();
    const el = screen()!;
    expect(el.className).toMatch(/\bfixed inset-0\b/);
    expect(el.getAttribute('aria-modal')).toBe('true');
    expect(el.querySelector('#plans-title')?.textContent).toBe('Choose a plan');
    expect(el.querySelector('.pw[data-center]')).not.toBeNull();
    expect(el.querySelector('.drag')).not.toBeNull();
    const close = button(/^Close$/, el)!;
    expect(close.className).toContain('no-drag');
    expect(close.parentElement!.className).toContain('var(--wco-right)');
  });

  // every way in that only asks for the screen: it opens over what is there and Esc or × closes it again
  const entries: [string, () => void][] = [
    ['the promo cards, a notice, Suggestions (ui.openPlans)', () => ui.openPlans()],
    ["the rail's + (Add a cloud computer)", () => addCloudComputer()],
    ["the account menu's Upgrade plan on a team", () => ui.openPlans({ kind: 'auto', prefer: 'team' })],
    ["Settings' search for Plans", () => ui.openSettings('billing', settingAnchorId(BILLING_PLANS_TITLE))],
    ["Settings' Billing row on Free", () => ui.openSettings('billing')],
  ];
  for (const [name, open] of entries) {
    it(`${name}: opens it, Esc closes it`, async () => {
      cloudState.view = { ...mockCloudView('no-plan'), teams: [] };
      act(() => ui.openSettings('voice'));
      act(open);
      await shown();
      expect(billing()).toBeNull();
      press('Escape');
      await gone();
      expect([getState().plans, getState().settingsSection]).toEqual([null, 'voice']);
    });

    it(`${name}: opens it, × closes it`, async () => {
      cloudState.view = { ...mockCloudView('no-plan'), teams: [] };
      act(open);
      await shown();
      click(button(/^Close$/, screen()!));
      await gone();
      expect([getState().plans, getState().settingsSection]).toEqual([null, null]);
    });
  }

  it("the cloud's ended-plan notice opens it (See plans), and Esc closes it", async () => {
    cloudState.view = { ...mockCloudView('export-only'), teams: [] };
    act(() => useCloudLink.setState({ computer: 'cloud' }));
    const notice = document.createElement('div');
    document.body.appendChild(notice);
    const r = createRoot(notice);
    act(() => r.render(createElement(CloudStateNotice)));
    click(button(/^See plans$/, notice));
    await shown();
    expect(screen()!.querySelector('#plans-title')?.textContent).toBe('Choose a plan');
    press('Escape');
    await gone();
    expect([getState().plans, getState().settingsSection]).toEqual([null, null]);
    act(() => { r.unmount(); useCloudLink.setState({ computer: 'local' }); });
  });

  it("a paused server's notice asks for the card while a payment is owed, else opens it (Plans)", async () => {
    const server = mockServerView({ id: 'srv_1', name: 'Shed', hostName: 'shed', state: 'paused', late: false, paired: true, specs: { cpu: 2, memoryMb: 4096, diskGb: 40, os: 'Debian 12' } });
    const owing = mockCloudView('on-hold');
    cloudState.view = { ...owing, account: { ...owing.account!, subscription: { ...owing.account!.subscription!, status: 'on_hold' } }, teams: [], computers: [server], servers: { slots: 1, used: 1 } };
    act(() => useCloudLink.setState({ computer: 'cloud', team: serverSlot('srv_1') }));
    const notice = document.createElement('div');
    document.body.appendChild(notice);
    const r = createRoot(notice);
    act(() => r.render(createElement(CloudStateNotice)));
    expect(button(/^Plans$/, notice)).toBeUndefined();
    click(button(/^Update card$/, notice));
    expect(calls.openBilling).toHaveBeenCalledTimes(1);
    cloudState.view = { ...mockCloudView('running'), teams: [], computers: [server], servers: { slots: 1, used: 1 } };
    act(() => r.render(createElement(CloudStateNotice, { key: 'again' })));
    expect(button(/^Update card$/, notice)).toBeUndefined();
    click(button(/^Plans$/, notice));
    await shown();
    act(() => { r.unmount(); useCloudLink.setState({ computer: 'local', team: undefined }); });
  });

  it("Billing's Change plan opens it over Billing, and closing goes back to Billing", async () => {
    cloudState.view = { ...mockCloudView('running'), teams: [] };
    act(() => ui.openBilling());
    await vi.waitFor(() => expect(billing()).not.toBeNull());
    expect(screen()).toBeNull();
    click(button(/^Change plan$/, billing()!));
    await shown();
    expect(screen()!.querySelector('#plans-title')?.textContent).toBe('Change your plan');
    expect(screen()!.textContent).toContain('Current plan');
    // Billing beneath stands down: Esc is the screen's
    press('Escape');
    await gone();
    expect([getState().plans, getState().settingsSection]).toEqual([null, 'billing']);
    expect(billing()).not.toBeNull();
    click(button(/^Change plan$/, billing()!));
    await shown();
    click(button(/^Close$/, screen()!));
    await gone();
    expect(billing()).not.toBeNull();
  });

  it("a change's confirm dialog over it takes Esc first; confirming makes the change and closes the screen", async () => {
    cloudState.view = { ...mockCloudView('running'), teams: [] };
    act(() => ui.openPlans({ kind: 'own' }));
    await shown();
    click(button(/Upgrade to Ultra/, screen()!));
    await vi.waitFor(() => expect(calls.previewPlanChange).toHaveBeenCalledWith('ultra', 'monthly', undefined, undefined));
    const confirmDialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find((d) => d !== screen() && /\?$/.test(d.querySelector('h2')?.textContent ?? ''));
    await vi.waitFor(() => expect(confirmDialog()).toBeDefined());
    press('Escape');
    expect(confirmDialog()).toBeUndefined();
    expect(screen()).not.toBeNull();
    expect(getState().plans).toEqual({ kind: 'own' });
    click(button(/Upgrade to Ultra/, screen()!));
    await vi.waitFor(() => expect(confirmDialog()).toBeDefined());
    click([...confirmDialog()!.querySelectorAll('button')].at(-1));
    await vi.waitFor(() => expect(calls.changePlan).toHaveBeenCalledWith('ultra', 'monthly', undefined, undefined));
    await gone();
    expect(getState().plans).toBeNull();
  });

  it('asked for while a payment needs fixing, Billing opens at the fix instead, and closing it clears the ask', async () => {
    cloudState.view = { ...mockCloudView('past-due'), teams: [] };
    act(() => ui.openPlans());
    await vi.waitFor(() => expect(billing()).not.toBeNull());
    expect(screen()).toBeNull();
    // Settings opens with its search field focused
    press('Escape', document.activeElement!);
    await vi.waitFor(() => expect(billing()).toBeNull());
    expect([getState().plans, getState().settingsSection]).toEqual([null, null]);
  });

  it('Billing asked for without a plan: once one is bought on the Plans screen, Billing shows it', async () => {
    cloudState.view = { ...mockCloudView('no-plan'), teams: [] };
    act(() => ui.openBilling());
    await shown();
    cloudState.view = { ...mockCloudView('running'), teams: [] };
    // the mocked account doesn't tell its readers: anything the host reads draws it again
    act(() => { ui.openSettings('voice'); ui.openPlans({ kind: 'auto', billing: true }); });
    await gone();
    await vi.waitFor(() => expect(billing()).not.toBeNull());
    expect([getState().plans, getState().settingsSection]).toEqual([null, 'billing']);
    expect(billing()!.textContent).toContain('$49 / month');
  });
});
