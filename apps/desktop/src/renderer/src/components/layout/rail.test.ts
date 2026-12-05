/**
 * The rail at the window's left edge: AppuBot's icon, every computer to switch to (the one on screen filled, with its
 * connection's dot), Add a cloud computer without a plan of their own, then who is signed in (Settings and the account
 * in its menu). The sidebar's top strip keeps only Today, search and +, and Connect apps is a full-width pill at its foot.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CloudAccountView } from '@appubot/protocol';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const cloudState: { view: unknown; supported: boolean; loading: boolean; busy: Record<string, true> } = { view: null, supported: true, loading: false, busy: {} };
vi.mock('../../features/cloud/cloudAccount', async (orig) => {
  const real = await orig<typeof import('../../features/cloud/cloudAccount')>();
  const useCloud = Object.assign(<T,>(sel: (s: typeof cloudState) => T): T => sel(cloudState), {
    getState: () => cloudState, setState: (p: Partial<typeof cloudState>) => Object.assign(cloudState, p), subscribe: () => () => {},
  });
  return { ...real, useCloud };
});

// server rendering reads a store's first state, so the computer on screen is a plain object here
const link: { computer: 'local' | 'cloud'; team?: string; switching: boolean; conn: string; ready: boolean } = { computer: 'local', switching: false, conn: 'connected', ready: true };
vi.mock('../../features/cloud/cloudClient', async (orig) => {
  const real = await orig<typeof import('../../features/cloud/cloudClient')>();
  const useCloudLink = Object.assign(<T,>(sel: (s: typeof link) => T): T => sel(link), { getState: () => link, setState: (p: Partial<typeof link>) => Object.assign(link, p), subscribe: () => () => {} });
  return { ...real, useCloudLink };
});

// the apps connected, as the Connect apps button reads them
const apps: { connections: { slug: string; status: string }[] | null; toolkits: { slug: string; name: string; logo?: string; categories: string[]; authKind: string }[] } = { connections: null, toolkits: [] };
vi.mock('../../features/apps/appsData', async (orig) => {
  const real = await orig<typeof import('../../features/apps/appsData')>();
  const useAppsUi = Object.assign(<T,>(sel: (s: { connections: typeof apps.connections }) => T): T => sel({ connections: apps.connections }), { getState: () => apps, setState: () => {}, subscribe: () => () => {} });
  return { ...real, useAppsLive: () => {}, useAppsUi, useConnectedApps: () => ({ slugs: apps.toolkits.map((k) => k.slug), toolkits: apps.toolkits, loading: false }) };
});

describe('rail', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } }; });
  /** a fresh mock account (the mock keeps its team between calls) */
  const mockCloudView = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0]): Promise<CloudAccountView> => {
    vi.resetModules();
    return (await import('../../dev/mockCloud')).mockCloudView(state);
  };
  const { Rail } = await import('./Rail');
  const { Sidebar } = await import('./Sidebar');
  const rail = () => renderToStaticMarkup(createElement(Rail));
  const sidebar = () => renderToStaticMarkup(createElement(Sidebar));
  /** the rail's computer buttons, in order: [aria-label, current, dot] */
  const computers = (html: string) => [...html.split(/<ul[^>]*>/)[1]!.split('</ul>')[0]!.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, body]) => [
    /aria-label="([^"]*)"/.exec(attrs!)?.[1], attrs!.includes('aria-current="true"'), /data-dot="([^"]*)"/.exec(body!)?.[1] ?? null,
  ]);
  const show = (view: CloudAccountView, on: { computer: 'local' | 'cloud'; team?: string }) => {
    Object.assign(cloudState, { view, supported: true });
    Object.assign(link, { computer: on.computer, team: on.team });
  };

  it('lists every computer, the one on screen current with a green dot', async () => {
    const view = await mockCloudView('personal-team');
    show(view, { computer: 'cloud' });
    const list = computers(rail());
    expect(list).toHaveLength(3);
    expect(list.map(([, current]) => current)).toEqual([false, true, false]);
    expect(list[1]![2]).toBe('success');
    expect(list[0]![2]).toBeNull();
  });

  it('moves the fill and the dot when another computer is on screen', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    const list = computers(rail());
    expect(list.map(([, current]) => current)).toEqual([true, false, false]);
    expect(list[0]![2]).toBe('success');
    expect(list[1]![2]).toBeNull();
    show(await mockCloudView('personal-team'), { computer: 'cloud', team: 'team_acme' });
    expect(computers(rail()).map(([, current]) => current)).toEqual([false, false, true]);
  });

  it('marks a suspended computer with the attention dot', async () => {
    const view = await mockCloudView('personal-team');
    show({ ...view, teams: view.teams!.map((t) => ({ ...t, computer: t.computer && { ...t.computer, state: 'suspended' } })) } as CloudAccountView, { computer: 'cloud' });
    expect(computers(rail())[2]![2]).toBe('attention');
  });

  it('ends the computers with Add a cloud computer where the person has no plan of their own', async () => {
    show(await mockCloudView('no-plan'), { computer: 'local' });
    const list = computers(rail());
    expect(list.map(([label]) => label)).toEqual([expect.any(String), 'Add a cloud computer']);
    expect(list[0]![1]).toBe(true);
  });

  it('shows the signed-in person, with no words of its own', async () => {
    const view = await mockCloudView('running');
    show(view, { computer: 'local' });
    const html = rail();
    const who = view.account?.name ?? view.account?.email;
    expect(who).toBeTruthy();
    expect(html).toContain(`aria-label="${who}, Settings"`);
    expect(html).not.toContain('Connect apps');
    expect(html.replace(/<[^>]*>/g, '')).not.toMatch(/Settings|Computer/);
  });

  it('says Settings where nobody is signed in', async () => {
    show(await mockCloudView('signed-out'), { computer: 'local' });
    expect(rail()).toContain('aria-label="Settings"');
  });

  it('keeps only Today, search and + in the top strip, Connect apps at the foot, and no account or computer button in the sidebar', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    const html = sidebar();
    const strip = html.split('<nav')[0]!;
    expect(strip.match(/<button/g)?.length).toBe(3);
    expect(strip).toContain('aria-label="Today"');
    expect(html).not.toContain('Computer:');
    const foot = html.split('</nav>').at(-1)!;
    expect(foot).toMatch(/<button[^>]*data-variant="secondary"[^>]*>.*Connect apps<\/button>/);
    expect(foot.match(/<button/g)?.length).toBe(1);
    expect(html).not.toMatch(/aria-label="[^"]*Settings"/);
  });

  it('shows three popular apps\' logos and Connect apps while nothing is connected', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    Object.assign(apps, { connections: [], toolkits: [] });
    const foot = sidebar().split('</nav>').at(-1)!;
    expect(foot.match(/<img/g)?.length).toBe(3);
    expect(foot).toMatch(/>Connect apps<\/button>/);
  });

  it('shows the connected apps\' logos, three at most, and how many there are', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    const kit = (slug: string) => ({ slug, name: slug, logo: `https://logos.example/${slug}.svg`, categories: [], authKind: 'oauth2' });
    Object.assign(apps, {
      connections: ['gmail', 'slack', 'linear', 'figma', 'notion'].map((slug) => ({ slug, status: slug === 'notion' ? 'EXPIRED' : 'ACTIVE' })),
      toolkits: ['gmail', 'slack', 'linear', 'figma', 'notion'].map(kit),
    });
    const foot = sidebar().split('</nav>').at(-1)!;
    expect([...foot.matchAll(/<img[^>]*src="([^"]*)"/g)].map((m) => m[1])).toEqual(['gmail', 'slack', 'linear'].map((s) => `https://logos.example/${s}.svg`));
    expect(foot).toMatch(/>4 apps<\/button>/);
    expect(foot).toContain('aria-label="Connect apps, 4 apps"');
    Object.assign(apps, { connections: null, toolkits: [] });
  });
});
