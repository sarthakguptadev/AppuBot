// @vitest-environment happy-dom
/**
 * A card on the web: its page is framed from the cloud's own address with `allow-scripts` alone. What a card asks for can
 * be allowed only where the computer takes it, and only once the whole request can be read: a card too small for it
 * opens it in a dialog first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DashboardCard } from '@appubot/protocol';

const on = vi.hoisted(() => ({ role: 'full' as 'owner' | 'full' | 'limited' | null, rpc: vi.fn(async (_m: string, _p?: unknown): Promise<unknown> => ({ cards: [] })) }));
vi.mock('../../lib/platform', async (real) => ({ ...(await real<object>()), IS_WEB: true }));
vi.mock('../../lib/gateway', async (real) => ({
  ...(await real<object>()), rpc: on.rpc, activeComputer: () => 'cloud', connectionRole: () => on.role, gateway: () => ({ wireFetch: fetch }),
  cardFrameUrl: (path: string, dark: boolean) => cardPageUrl('https://site.test/app', path, dark),
}));
const { cardPageUrl } = await import('../brain/brainWire');
const { Refused, SourceAsk, canAllowHere } = await import('./cardAsk');
const { FramedBody } = await import('./cardFrame');

const TARGET = 'https://api.example.com/v1/forecast?latitude=18.52&longitude=73.86';
const card = { id: 'w', kind: 'number', title: 'Weather', data: { value: '–' }, w: 1, h: 1, updatedAt: 1, source: { kind: 'url', target: TARGET, everyS: 1800, allowed: false } } as unknown as DashboardCard;
let root: Root;
let host: HTMLDivElement;
let tall = 0;
let wide = 200;
const buttons = () => [...document.querySelectorAll('button')].map((b) => b.textContent).filter(Boolean);
const press = async (label: string) => { await act(async () => { [...document.querySelectorAll('button')].find((b) => b.textContent === label)!.click(); }); };
const show = async (el: ReturnType<typeof createElement>) => { await act(async () => { root.render(el); }); };

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => wide);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(() => tall);
  on.rpc.mockClear();
  on.role = 'full';
  wide = 200;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('what a card asks for', () => {
  it('is allowed on the card when all of it shows, exactly as it reads', async () => {
    tall = 40;
    await show(createElement(SourceAsk, { card }));
    expect(buttons()).toEqual(['Don\'t allow', 'Allow']);
    await press('Allow');
    expect(on.rpc).toHaveBeenCalledWith('dashboard.allow', { id: 'w', target: TARGET });
  });

  it('is opened larger first when the card cuts it off: no Allow until then', async () => {
    tall = 90;
    await show(createElement(SourceAsk, { card }));
    expect(buttons()).toEqual(['Review']);
    await press('Review');
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(TARGET);
    expect(on.rpc).not.toHaveBeenCalled();
    await press('Allow');
    expect(on.rpc).toHaveBeenCalledWith('dashboard.allow', { id: 'w', target: TARGET });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('is opened larger first on a card too narrow to read it on', async () => {
    tall = 40;
    wide = 60;
    await show(createElement(SourceAsk, { card }));
    expect(buttons()).toEqual(['Review']);
  });

  it('has no Allow where this connection may not', async () => {
    tall = 90;
    on.role = 'limited';
    await show(createElement(SourceAsk, { card }));
    await press('Review');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Allow it in AppuBot on');
    expect(buttons()).not.toContain('Allow');
  });

  it('is asked again after a refusal with the same request, and a second no changes nothing', async () => {
    tall = 40;
    const { source, ...rest } = card as DashboardCard & { source: { allowed: boolean } };
    const { allowed: _a, ...asked } = source;
    const refused = { ...rest, refused: { ...asked, everyS: 3600 } } as unknown as DashboardCard;
    const again = vi.fn();
    await show(createElement(Refused, { card: refused, onAskAgain: again }));
    expect(host.textContent).toContain('Refresh not allowed');
    await press('Ask again');
    expect(again).toHaveBeenCalledOnce();

    const done = vi.fn();
    await show(createElement(SourceAsk, { card: refused, onDone: done }));
    expect(host.textContent).toContain(TARGET);
    expect(host.textContent).toContain('1 hr');
    await press('Don\'t allow');
    expect(on.rpc).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledOnce();
    await press('Allow');
    expect(on.rpc).toHaveBeenCalledWith('dashboard.allow', { id: 'w', target: TARGET });
  });

  it('is allowed at the computer itself, or on the web for a cloud computer that takes it', () => {
    const web = { web: true, active: 'cloud' as const, slot: null };
    expect(canAllowHere({ web: false, active: 'local', wire: false, role: 'owner' })).toBe(true);
    expect(canAllowHere({ web: false, active: 'cloud', wire: true, role: 'owner' })).toBe(false);
    for (const [wire, role, may] of [[true, 'owner', true], [true, 'full', true], [true, 'limited', false], [true, null, false], [false, 'owner', true], [false, 'full', false]] as const) expect(canAllowHere({ ...web, wire, role })).toBe(may);
    expect(canAllowHere({ ...web, slot: 's:srv_1', wire: false, role: 'owner' })).toBe(false);
    expect(canAllowHere({ ...web, active: 'local', wire: false, role: 'owner' })).toBe(false);
  });
});

describe('a card’s own page', () => {
  it('is framed from the cloud’s address for cards, with allow-scripts alone', async () => {
    (window as unknown as { happyDOM: { settings: { disableIframePageLoading: boolean } } }).happyDOM.settings.disableIframePageLoading = true;
    vi.stubGlobal('IntersectionObserver', class { constructor(private fn: (e: unknown[]) => void) {} observe() { this.fn([{ isIntersecting: true }]); } disconnect() {} });
    await show(createElement(FramedBody, { card: { id: 'clock', kind: 'app', title: 'Clock', data: { html: '' }, w: 2, h: 2, updatedAt: 1, page: '/dashboard-pages/clock?v=acc_1.k-_9&at=1' } as unknown as DashboardCard }));
    const frame = host.querySelector('iframe')!;
    expect(frame.getAttribute('src')).toMatch(/^https:\/\/site\.test\/app\/v1\/brain\/gw\/dashboard-pages\/clock\?v=acc_1\.k-_9&at=1&theme=(dark|light)$/);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  });

  it('has an address only as a card’s page', () => {
    for (const path of ['/files/f_1?v=k', '/dashboard-pages/../files/f_1?v=k', '//evil.example/dashboard-pages/x?v=k', '/dashboard-pages/x', '/dashboard-pages/x?v=k#y']) expect(cardPageUrl('https://site.test/app', path, true)).toBeNull();
  });
});
