/**
 * The rail at the window's left edge: AppuBot's icon, its tabs (Bots, for now), then Chat with us and who is signed
 * in (Settings and the account in its menu). The computers moved to the sidebar's top strip: a filter of All, each
 * computer's icon (a computer off screen with a bot waiting, or on hold, carries the attention dot) and Add a computer,
 * left of search and +. Connect apps is a full-width pill at the sidebar's foot with four apps' logos after its name.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CloudAccountView } from '@appubot/protocol';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import gmailLogo from '../../assets/app-logos/gmail.svg';
import slackLogo from '../../assets/app-logos/slack.svg';
import notionLogo from '../../assets/app-logos/notion.svg';
import githubLogo from '../../assets/app-logos/github.svg';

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

// which computers have a bot waiting (features/cloud/attention.ts), a plain object for the same reason
const attention: { needs: Record<string, true> } = { needs: {} };
vi.mock('../../features/cloud/attention', async (orig) => {
  const real = await orig<typeof import('../../features/cloud/attention')>();
  const useAttention = Object.assign(<T,>(sel: (s: typeof attention) => T): T => sel(attention), { getState: () => attention, setState: (p: Partial<typeof attention>) => Object.assign(attention, p), subscribe: () => () => {} });
  return { ...real, useAttention };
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
  /** the sidebar's computer filter, in order: [aria-label, pressed, dot] (All first, where there are two or more) */
  const computers = (html: string) => {
    const bar = /<div role="toolbar"[^>]*>(.*?)<\/div><\/div><\/div>/.exec(html)?.[1] ?? '';
    return [...bar.matchAll(/<(button|span)([^>]*(?:aria-label|aria-pressed)="[^"]*"[^>]*)>(.*?)<\/\1>/g)].map(([, , attrs, body]) => [
      /aria-label="([^"]*)"/.exec(attrs!)?.[1] ?? body!.replace(/<[^>]*>/g, ''), attrs!.includes('aria-pressed="true"'), /data-dot="([^"]*)"/.exec(body!)?.[1] ?? null,
    ]);
  };
  /** the filter without its All */
  const machines = (html: string) => computers(html).filter(([label]) => label !== 'All');
  const show = (view: CloudAccountView, on: { computer: 'local' | 'cloud'; team?: string }) => {
    Object.assign(cloudState, { view, supported: true });
    Object.assign(link, { computer: on.computer, team: on.team });
    attention.needs = {};
  };
  const strip = (html: string) => html.split('<nav')[0]!;

  it('has one tab, Bots, picked, where the computers were', async () => {
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    const html = rail();
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toContain('aria-label="Bots"');
    expect(tabs[0]).toContain('aria-selected="true"');
    expect(html).not.toContain('Cloud Computer');
    expect(html).not.toContain('aria-label="Add a');
  });

  it('lists every computer in the strip\'s filter, All picked, whichever is on screen', async () => {
    const view = await mockCloudView('personal-team');
    for (const on of [{ computer: 'cloud' as const }, { computer: 'local' as const }, { computer: 'cloud' as const, team: 'team_acme' }]) {
      show(view, on);
      const list = computers(sidebar());
      expect(list.map(([label]) => label)).toEqual(['All', expect.any(String), 'My Cloud Computer', 'Acme Cloud Computer']);
      expect(list.map(([, pressed]) => pressed)).toEqual([true, false, false, false]);
      expect(list.map(([, , dot]) => dot)).toEqual([null, null, null, null]);
    }
  });

  it('puts the filter before search and +, clear of macOS\'s traffic lights', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    const top = strip(sidebar());
    expect(top.indexOf('role="toolbar"')).toBeLessThan(top.indexOf('aria-label="Search"'));
    expect(top.indexOf('aria-label="Search"')).toBeLessThan(top.indexOf('aria-label="New bot"'));
    expect(top).toMatch(/class="[^"]*\bps-5\b/);
    // more than fit scroll sideways, never under search and +
    expect(/<div role="toolbar"[^>]*class="([^"]*)"/.exec(top)![1]).toContain('min-w-0');
    expect(top).toContain('overflow-x-auto');
  });

  it('marks a suspended computer with the attention dot', async () => {
    const view = await mockCloudView('personal-team');
    show({ ...view, teams: view.teams!.map((t) => ({ ...t, computer: t.computer && { ...t.computer, state: 'suspended' } })) } as CloudAccountView, { computer: 'cloud' });
    expect(machines(sidebar())[2]![2]).toBe('attention');
  });

  it('ends the computers with Add a cloud computer where the person has no plan of their own: this Mac\'s icon and Add, no filter', async () => {
    show(await mockCloudView('no-plan'), { computer: 'local' });
    const list = computers(sidebar());
    expect(list.map(([label]) => label)).toEqual([expect.any(String), 'Add a cloud computer']);
    expect(list.map(([, pressed]) => pressed)).toEqual([false, false]);
    expect(sidebar()).not.toContain('aria-pressed');
  });

  describe('where the account lists more computers of the person\'s own', () => {
    type Mock = import('../../dev/mockCloud').MockComputer;
    const withComputers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], list: Partial<Mock>[]): Promise<CloudAccountView> => {
      vi.resetModules();
      const m = await import('../../dev/mockCloud');
      return { ...m.mockCloudView(state), computers: list.map((c, i) => m.mockComputerView({ id: `ws_${i + 1}`, name: `Box ${i + 1}`, plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true, ...c })) };
    };

    it('lists each after the first cloud computer and before a team\'s, and ends with Add a computer', async () => {
      show(await withComputers('personal-team', [{ name: 'Research' }, { name: 'Client work' }]), { computer: 'cloud', team: 'c:ws_1' });
      expect(machines(sidebar()).map(([label]) => label)).toEqual([expect.any(String), expect.any(String), 'Research', 'Client work', 'Acme Cloud Computer', 'Add a computer']);
    });

    it('greys the one being set up, marks one on hold and one with a bot waiting', async () => {
      show(await withComputers('running', [{ phase: 'on-hold' }, {}, { phase: 'provisioning', paired: false }]), { computer: 'cloud' });
      attention.needs = { 'cloud:c:ws_2': true };
      const html = sidebar();
      expect(machines(html).map(([label, , dot]) => [label, dot])).toEqual([[expect.any(String), null], [expect.any(String), null], ['Box 1', 'attention'], ['Box 2 · Needs you', 'attention'], ['Box 3', null], ['Add a computer', null]]);
      expect(/<button[^>]*aria-label="Box 3"[^>]*>/.exec(html)![0]).toContain('disabled');
      attention.needs = {};
    });

    it('has no Add at the most a person may hold, nor while their own plan is on hold or paused', async () => {
      show(await withComputers('running', [{}, {}, {}, {}, {}]), { computer: 'cloud' });
      expect(machines(sidebar())).toHaveLength(7);
      expect(sidebar()).not.toContain('Add a computer');
      for (const state of ['on-hold', 'suspended'] as const) {
        show(await withComputers(state, [{}]), { computer: 'local' });
        expect(strip(sidebar())).not.toContain('aria-label="Add a');
      }
    });

    it('keeps Add a cloud computer, to Billing\'s plan cards, for someone with no plan of their own', async () => {
      show(await withComputers('no-plan', []), { computer: 'local' });
      expect(machines(sidebar()).map(([label]) => label)).toEqual([expect.any(String), 'Add a cloud computer']);
    });
  });

  it('is the filter as the rail was while the account lists none: a plan of their own has no Add', async () => {
    for (const state of ['running', 'personal-team', 'ending', 'on-hold'] as const) {
      show(await mockCloudView(state), { computer: 'local' });
      expect(strip(sidebar())).not.toContain('aria-label="Add a');
    }
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    expect(machines(sidebar()).map(([label]) => label)).toEqual([expect.any(String), 'My Cloud Computer', 'Acme Cloud Computer']);
  });

  it('marks a computer off screen that has a bot waiting, and never the one on screen', async () => {
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    attention.needs = { local: true, cloud: true, 'cloud:team_acme': true };
    const list = machines(sidebar());
    expect(list.map(([, , dot]) => dot)).toEqual(['attention', null, 'attention']);
    expect(list[0]![0]).toMatch(/ · Needs you$/);
    expect(list[1]![0]).not.toMatch(/Needs you/);
    attention.needs = {};
    expect(machines(sidebar()).map(([, , dot]) => dot)).toEqual([null, null, null]);
  });

  it('opens + as a menu of the computers while all of them show, and as New bot with one', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    expect(/<button[^>]*aria-label="New bot"[^>]*>/.exec(sidebar())![0]).toContain('aria-haspopup="menu"');
    cloudState.supported = false;
    expect(/<button[^>]*aria-label="New bot"[^>]*>/.exec(sidebar())![0]).not.toContain('aria-haspopup');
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

  it('has Chat with us right above the account, signed in or not', async () => {
    for (const state of ['running', 'signed-out'] as const) {
      show(await mockCloudView(state), { computer: 'local' });
      const html = rail();
      const foot = html.slice(html.indexOf('min-h-2 flex-1'));
      const labels = [...foot.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
      expect(labels).toHaveLength(2);
      expect(labels[0]).toBe('Chat with us');
      expect(labels[1]).toMatch(/Settings$/);
      expect(foot).not.toContain('data-dot');
    }
  });

  it('says Settings where nobody is signed in', async () => {
    show(await mockCloudView('signed-out'), { computer: 'local' });
    expect(rail()).toContain('aria-label="Settings"');
  });

  it('starts the strip clear of macOS\'s traffic lights, and near the roster\'s edge elsewhere, with this computer\'s own word', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    expect(strip(sidebar())).toMatch(/class="[^"]*\bps-5\b/);
    const w = (globalThis as unknown as { window: { location: { search: string } } }).window;
    w.location.search = '?platform=win32';
    vi.resetModules();
    try {
      const win = renderToStaticMarkup(createElement((await import('./Sidebar')).Sidebar));
      expect(strip(win)).toMatch(/class="[^"]*\bps-2\b/);
      expect(machines(win)[0]![0]).toMatch(/PC|Mac/);
    } finally {
      w.location.search = '';
      vi.resetModules();
    }
  });

  it('keeps this Mac\'s icon, search and + in the top strip with one computer, Connect apps at the foot, and no account button in the sidebar', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    // a build without the account service lists this Mac alone: its icon, no All, no Add
    cloudState.supported = false;
    const html = sidebar();
    const strip = html.split('<nav')[0]!;
    expect(strip.match(/<button/g)?.length).toBe(2);
    expect(computers(html)).toEqual([[expect.any(String), false, null]]);
    expect(strip).toContain('aria-label="Search"');
    expect(strip).not.toContain('aria-label="Home"');
    expect(html).not.toContain('Computer:');
    const foot = html.split('</nav>').at(-1)!;
    expect(foot.match(/<button/g)?.length).toBe(1);
    expect(foot).toMatch(/<button[^>]*>.*Connect apps<\/span>.*<\/button>/);
    const logos = [gmailLogo, slackLogo, notionLogo, githubLogo].map((src) => src.replaceAll("'", '&#x27;'));
    expect([...foot.matchAll(/<img src="([^"]*)"/g)].map((m) => m[1])).toEqual(logos);
    expect(html).not.toMatch(/aria-label="[^"]*Settings"/);
  });
});
