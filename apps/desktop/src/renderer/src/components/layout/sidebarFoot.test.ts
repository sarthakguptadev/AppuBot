/**
 * The foot (2026-12-05: from the sidebar's foot to the activity bar's): the computer picker, and who is signed in, their
 * picture with Settings and Account in its menu. No Connect apps button any more (the Marketplace's icon opens it). The
 * sidebar's top strip keeps only fold, search and + (Today went, 2026-12-05).
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const cloudState: { view: unknown; supported: boolean; loading: boolean; busy: Record<string, true> } = { view: null, supported: true, loading: false, busy: {} };
vi.mock('../../features/cloud/cloudAccount', async (orig) => {
  const real = await orig<typeof import('../../features/cloud/cloudAccount')>();
  const useCloud = Object.assign(<T,>(sel: (s: typeof cloudState) => T): T => sel(cloudState), {
    getState: () => cloudState, setState: (p: Partial<typeof cloudState>) => Object.assign(cloudState, p), subscribe: () => () => {},
  });
  return { ...real, useCloud };
});

describe('sidebar foot', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {} }; });
  const { mockCloudView } = await import('../../dev/mockCloud');
  const { Sidebar } = await import('./Sidebar');
  const { ActivityBar } = await import('./ActivityBar');
  const render = () => renderToStaticMarkup(createElement(Sidebar));
  const bar = () => renderToStaticMarkup(createElement(ActivityBar));

  it('shows the signed-in person and the computer in the activity bar, and no Connect apps button anywhere', () => {
    const view = mockCloudView('running');
    Object.assign(cloudState, { view, supported: true });
    const html = bar();
    const who = view.account?.name ?? view.account?.email;
    expect(who).toBeTruthy();
    expect(html).toContain(`aria-label="${who}, Settings"`);
    expect(html).toContain('aria-label="Computer:');
    expect(html + render()).not.toContain('aria-label="Connect apps"');
  });

  it('says Settings where nobody is signed in', () => {
    Object.assign(cloudState, { view: mockCloudView('signed-out'), supported: true });
    expect(bar()).toContain('aria-label="Settings"');
  });

  it('keeps only fold, search and + in the top strip', () => {
    Object.assign(cloudState, { view: mockCloudView('running'), supported: true });
    const strip = render().split('<nav')[0]!;
    expect(strip.match(/<button/g)?.length).toBe(3);
    expect(strip).not.toContain('aria-label="Today"');
    expect(strip).toContain('aria-label="Fold the sidebar"');
    expect(strip).not.toContain('Computer:');
  });
});
