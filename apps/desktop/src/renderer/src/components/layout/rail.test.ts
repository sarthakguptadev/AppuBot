/**
 * The rail at the window's left edge: AppuBot's icon, its tabs (Bots, for now), the pages pinned and the ⋯ of every page, then who is signed in
 * (Settings, Support and the account in its menu). The computers moved to the sidebar's top strip: a filter of All, each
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

// the sidebar folded or not (sidebarFold.ts), a plain object for the same reason as below
const fold = { folded: false };
vi.mock('./sidebarFold', async (orig) => {
  const real = await orig<typeof import('./sidebarFold')>();
  const useSidebarFold = Object.assign(<T,>(sel: (s: typeof fold) => T): T => sel(fold), { getState: () => fold, setState: (p: Partial<typeof fold>) => Object.assign(fold, p), subscribe: () => () => {} });
  return { ...real, useSidebarFold, setSidebarFolded: (folded: boolean) => { fold.folded = folded; } };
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

// the person's pins (railPages.ts), a plain object for the same reason
const railPins: { pins: Record<string, boolean> } = { pins: {} };
vi.mock('./railPages', async (orig) => {
  const real = await orig<typeof import('./railPages')>();
  const useRailPins = Object.assign(<T,>(sel: (s: typeof railPins) => T): T => sel(railPins), { getState: () => railPins, setState: (p: Partial<typeof railPins>) => Object.assign(railPins, p), subscribe: () => () => {} });
  return { ...real, useRailPins };
});

describe('rail', async () => {
  beforeAll(() => { (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } }; });
  /** a fresh mock account (the mock keeps its team between calls) */
  const mockCloudView = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0]): Promise<CloudAccountView> => {
    vi.resetModules();
    return (await import('../../dev/mockCloud')).mockCloudView(state);
  };
  const { PageButton, Rail } = await import('./Rail');
  const { LayoutDashboard, Library } = await import('../ui/icons');
  const { Sidebar } = await import('./Sidebar');
  const { useStore } = await import('../../lib/store');
  const rail = () => renderToStaticMarkup(createElement(Rail));
  const { TabRow } = await import('./TabRow');
  const sidebar = () => renderToStaticMarkup(createElement(Sidebar));
  const topRow = () => renderToStaticMarkup(createElement(TabRow));
  const { computerFilterItems } = await import('./ComputerFilter');
  const { useComputers } = await import('../../features/cloud/ComputerMenu');
  const { useCloud } = await import('../../features/cloud/cloudAccount');
  const { useT } = await import('../../lib/i18n');
  /** the computers button's menu as it would open, in order: [label, checked, state, disabled] (separators as '—') */
  const menu = (): (string | [string, boolean, string | null, boolean])[] => {
    let out: ReturnType<typeof computerFilterItems> = [];
    function Dump() {
      const t = useT();
      const { computers, canAdd, canAddMore } = useComputers();
      out = computerFilterItems({ computers, filter: null, view: useCloud((s) => s.view), canAdd, canAddMore, onRename: () => {}, t });
      return null;
    }
    renderToStaticMarkup(createElement(Dump));
    return out.map((it) => (it === 'separator' ? '—' : [it.label, !!it.checked, it.hint ? renderToStaticMarkup(it.hint as never).replace(/<[^>]*>/g, '') : null, !!it.disabled]));
  };
  /** the menu's computers: [label, state, disabled] */
  const machines = () => menu().filter((r): r is [string, boolean, string | null, boolean] => typeof r !== 'string' && r[0] !== 'All computers' && !r[0].startsWith('Add a')).map(([label, , state, disabled]) => [label, state, disabled]);
  /** the strip's computers button: [aria-label, which it shows, its dot] */
  const button = (html: string) => {
    const m = /<button([^>]*data-computer-filter="([^"]*)"[^>]*)>(.*?)<\/button>/.exec(html);
    return m ? [/aria-label="([^"]*)"/.exec(m[1]!)?.[1], m[2], /data-dot="([^"]*)"/.exec(m[3]!)?.[1] ?? null] : null;
  };
  const show = (view: CloudAccountView, on: { computer: 'local' | 'cloud'; team?: string }) => {
    Object.assign(cloudState, { view, supported: true });
    Object.assign(link, { computer: on.computer, team: on.team });
    attention.needs = {};
  };
  const strip = (html: string) => html.split('<nav')[0]!;

  it('has one tab, Bots, picked, in a rounded square, where the computers were', async () => {
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    const html = rail();
    const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toContain('aria-label="Bots"');
    expect(tabs[0]).toContain('aria-selected="true"');
    expect(tabs[0]).toContain('rounded-control');
    expect(tabs[0]).not.toContain('ab-pill');
    expect(html).not.toContain('Cloud Computer');
    expect(html).not.toContain('aria-label="Add a');
  });

  it('has every page in the rail, in order, then the ⋯, until the person unpins one', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    const labels = () => [...rail().matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]).slice(0, -1);
    railPins.pins = {};
    expect(labels()).toEqual(['Bots', 'Dashboard', 'Library', 'Planning', 'Workflows', 'Marketplace', 'More']);
    expect(/<button[^>]*aria-label="More"[^>]*>/.exec(rail())![0]).toContain('aria-haspopup="menu"');
    railPins.pins = { library: false, planning: true };
    expect(labels()).toEqual(['Bots', 'Dashboard', 'Planning', 'Workflows', 'Marketplace', 'More']);
    // an unpinned page stays out while it is the one open: the ⋯ is filled for it
    const first = useStore.getInitialState();
    const was = first.mainPage;
    first.mainPage = 'library';
    try {
      expect(labels()).not.toContain('Library');
      expect(/<button[^>]*data-rail-on[^>]*>/.exec(rail())![0]).toContain('aria-label="More"');
    } finally { first.mainPage = was; }
    const { railPinned } = await import('./railPages');
    expect(railPinned('dashboard', {})).toBe(true);
    expect(railPinned('dashboard', { dashboard: false })).toBe(false);
    expect(railPinned('dashboard', { dashboard: true })).toBe(true);
  });

  it('has the first four pinned pages in a phone-size bar, the ⋯ filled while another is open', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    const first = useStore.getInitialState();
    const was = { narrow: first.narrow, mainPage: first.mainPage };
    const labels = () => [...rail().matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]).slice(0, -1);
    Object.assign(first, { narrow: true, mainPage: 'marketplace' });
    try {
      railPins.pins = {};
      expect(labels()).toEqual(['Bots', 'Dashboard', 'Library', 'Planning', 'Workflows', 'More']);
      expect(/<button[^>]*data-rail-on[^>]*>/.exec(rail())![0]).toContain('aria-label="More"');
      railPins.pins = { dashboard: false };
      expect(labels()).toEqual(['Bots', 'Library', 'Planning', 'Workflows', 'Marketplace', 'More']);
    } finally { Object.assign(first, was); }
  });

  it('has the Dashboard right under the Bots tab, a rounded square dressed as the tab is, filled while the page is open', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    railPins.pins = {};
    const html = rail();
    const buttons = [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    const tab = buttons.findIndex((b) => b.includes('aria-label="Bots"'));
    const dash = buttons[tab + 1]!;
    expect(dash).toContain('aria-label="Dashboard"');
    expect(dash).toContain('aria-pressed="false"');
    const classOf = (b: string) => /class="([^"]*)"/.exec(b)![1]!.split(' ');
    // a rounded square at rest, like the tab, in the Round look too; open, it is filled exactly as the picked tab is
    expect(classOf(dash)).toEqual(expect.arrayContaining(['squircle', 'size-[36px]', 'rounded-control']));
    expect(classOf(dash)).not.toContain('ab-pill');
    expect(classOf(dash)).not.toContain('ab-edge');
    const on = renderToStaticMarkup(createElement(PageButton, { item: { page: 'dashboard', icon: LayoutDashboard, label: 'dashboard.title' }, on: true }));
    expect(on).toContain('aria-pressed="true"');
    expect(new Set(classOf(/<button[^>]*>/.exec(on)![0]))).toEqual(new Set(classOf(buttons[tab]!)));
    expect(sidebar().split('<nav')[0]).not.toContain('aria-label="Dashboard"');
  });

  it('has the Library under the Dashboard, dressed as it is, filled while the page is open', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    railPins.pins = {};
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    const classOf = (b: string) => /class="([^"]*)"/.exec(b)![1]!.split(' ');
    const at = buttons(rail());
    const dash = at.findIndex((b) => b.includes('aria-label="Dashboard"'));
    const library = at[dash + 1]!;
    expect(library).toContain('aria-label="Library"');
    expect(library).toContain('aria-pressed="false"');
    expect(new Set(classOf(library))).toEqual(new Set(classOf(at[dash]!)));
    const on = buttons(renderToStaticMarkup(createElement(PageButton, { item: { page: 'library', icon: Library, label: 'library.title' }, on: true })))[0]!;
    expect(on).toContain('aria-pressed="true"');
    expect(new Set(classOf(on))).toEqual(new Set(classOf(at.find((b) => b.includes('aria-label="Bots"'))!)));
  });

  it('has Workflows last of the pages, under Planning, dressed as they are', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    railPins.pins = {};
    const buttons = (html: string) => [...html.matchAll(/<button[^>]*>/g)].map((m) => m[0]);
    const classOf = (b: string) => /class="([^"]*)"/.exec(b)![1]!.split(' ');
    const at = buttons(rail());
    const planning = at.findIndex((b) => b.includes('aria-label="Planning"'));
    const workflows = at[planning + 1]!;
    expect(workflows).toContain('aria-label="Workflows"');
    expect(workflows).toContain('aria-pressed="false"');
    expect(new Set(classOf(workflows))).toEqual(new Set(classOf(at[planning]!)));
  });

  it('has one square for the whole rail, behind the one button open, and a filled icon for every tab and page', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    railPins.pins = {};
    const html = rail();
    expect(html.match(/class="rail-square /g)).toHaveLength(1);
    const on = [...html.matchAll(/<button[^>]*data-rail-on[^>]*>/g)].map((m) => m[0]);
    expect(on).toHaveLength(1);
    expect(on[0]).toContain('aria-label="Bots"');
    expect(html.match(/class="rail-icon"/g)).toHaveLength(6);
    expect(html.match(/class="rail-solid"/g)).toHaveLength(6);
  });

  it('starts with the tabs, on the sidebar\'s own background, with no icon of AppuBot above them', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    const html = rail();
    expect(html).toMatch(/^<div class="[^"]*"[^>]*><div role="tablist"/);
    expect(html).not.toContain('app-rail');
    expect(html).not.toContain('background:#');
  });

  it('puts one round computers button before search and +, dressed as they are, All by default', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    const top = strip(sidebar());
    expect(button(top)).toEqual(['All computers', 'all', null]);
    const tag = /<button[^>]*data-computer-filter[^>]*>/.exec(top)![0];
    const search = /<button[^>]*aria-label="Search"[^>]*>/.exec(top)![0];
    expect(/class="([^"]*)"/.exec(tag)![1]).toBe(/class="([^"]*)"/.exec(search)![1]);
    expect(tag).toContain('aria-haspopup="menu"');
    expect(top.indexOf('data-computer-filter')).toBeLessThan(top.indexOf('aria-label="Search"'));
    expect(top.indexOf('aria-label="Search"')).toBeLessThan(top.indexOf('aria-label="New bot"'));
    expect(top).not.toContain('role="toolbar"');
  });

  it('lists All computers, checked, then every computer, whichever is on screen', async () => {
    const view = await mockCloudView('personal-team');
    for (const on of [{ computer: 'cloud' as const }, { computer: 'local' as const }, { computer: 'cloud' as const, team: 'team_acme' }]) {
      show(view, on);
      const list = menu();
      expect(list.map((r) => (typeof r === 'string' ? r : r[0]))).toEqual(['All computers', '—', expect.any(String), 'My Cloud Computer', 'Acme Cloud Computer']);
      expect(list.map((r) => (typeof r === 'string' ? r : r[1]))).toEqual([true, '—', false, false, false]);
    }
  });

  it('says why a computer can\'t answer, beside its name', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    // the team's computer sleeps in the mock
    expect(machines().find(([label]) => label === 'Acme Cloud Computer')![1]).toBe('Asleep');
    expect(machines()[0]![1]).toBeNull();
  });

  it('gives each of the person\'s servers its dot, Slow, Offline or Paused beside it; while servers are off the menu is as before', async () => {
    const SPECS = { cpu: 4, memoryMb: 8192, diskGb: 80, os: 'Ubuntu 24.04' };
    const withServers = async (off: boolean) => {
      vi.resetModules();
      const m = await import('../../dev/mockCloud');
      const v = m.mockCloudView('running');
      const list = [{ name: 'Box A' }, { name: 'Box B', late: true }, { name: 'Box C', state: 'offline' as const }, { name: 'Box D', state: 'paused' as const }]
        .map((x, i) => m.mockServerView({ id: `srv_${i + 1}`, hostName: 'h', state: 'online', paired: true, specs: SPECS, ...x }));
      return { ...v, computers: [...(v.computers ?? []), ...list], ...(off ? {} : { servers: { slots: 4, used: 4 } }) } as CloudAccountView;
    };
    show(await withServers(false), { computer: 'local' });
    expect(machines().filter(([label]) => String(label).startsWith('Box'))).toEqual([['Box A', '', false], ['Box B', 'Slow', false], ['Box C', 'Offline', false], ['Box D', 'Paused', false]]);
    let items: ReturnType<typeof computerFilterItems> = [];
    function Dump() {
      const t = useT();
      const { computers, canAdd, canAddMore } = useComputers();
      items = computerFilterItems({ computers, filter: null, view: useCloud((s) => s.view), canAdd, canAddMore, onRename: () => {}, t });
      return null;
    }
    renderToStaticMarkup(createElement(Dump));
    const dots = items.filter((it): it is Exclude<typeof it, 'separator'> => it !== 'separator' && it.label.startsWith('Box'))
      .map((it) => /bg-(success|attention|\[color-mix)/.exec(renderToStaticMarkup(it.hint as never))?.[1] ?? null);
    expect(dots).toEqual(['success', 'attention', '[color-mix', null]);
    const off = await withServers(true);
    show(off, { computer: 'local' });
    const shown = menu();
    show({ ...off, computers: off.computers?.filter((c) => c.kind !== 'server') }, { computer: 'local' });
    expect(shown).toEqual(menu());
    expect(JSON.stringify(shown)).not.toContain('Box');
  });

  it('marks the button while a computer is suspended', async () => {
    const view = await mockCloudView('personal-team');
    show({ ...view, teams: view.teams!.map((t) => ({ ...t, computer: t.computer && { ...t.computer, state: 'suspended' } })) } as CloudAccountView, { computer: 'cloud' });
    expect(button(sidebar())![2]).toBe('attention');
  });

  it('ends with Add a cloud computer where the person has no plan of their own; with one computer, its icon and no All', async () => {
    show(await mockCloudView('no-plan'), { computer: 'local' });
    expect(menu().map((r) => (typeof r === 'string' ? r : r[0]))).toEqual([expect.any(String), '—', 'Add a cloud computer']);
    expect((menu()[0] as [string, boolean, string | null, boolean])[1]).toBe(true);
    expect(button(sidebar())).toEqual([expect.stringMatching(/^Computer: /), 'local', null]);
  });

  describe('where the account lists more computers of the person\'s own', () => {
    type Mock = import('../../dev/mockCloud').MockComputer;
    const withComputers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], list: Partial<Mock>[]): Promise<CloudAccountView> => {
      vi.resetModules();
      const m = await import('../../dev/mockCloud');
      return { ...m.mockCloudView(state), computers: list.map((c, i) => m.mockComputerView({ id: `ws_${i + 1}`, name: `Box ${i + 1}`, plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true, ...c })) };
    };
    const labels = () => menu().map((r) => (typeof r === 'string' ? r : r[0]));

    it('lists each after the first cloud computer and before a team\'s, and ends with Add a computer', async () => {
      show(await withComputers('personal-team', [{ name: 'Research' }, { name: 'Client work' }]), { computer: 'cloud', team: 'c:ws_1' });
      expect(labels()).toEqual(['All computers', '—', expect.any(String), expect.any(String), 'Research', 'Client work', 'Acme Cloud Computer', '—', 'Add a computer']);
    });

    it('greys the one being set up, says one is held for payment, and marks the button for a bot waiting', async () => {
      show(await withComputers('running', [{ phase: 'on-hold' }, {}, { phase: 'provisioning', paired: false }]), { computer: 'cloud' });
      attention.needs = { 'cloud:c:ws_2': true };
      expect(machines().slice(2)).toEqual([['Box 1', 'Payment on hold', false], ['Box 2', 'Asleep', false], ['Box 3', null, true]]);
      expect(button(sidebar())![2]).toBe('attention');
      attention.needs = {};
    });

    it('has no Add at the most a person may hold, nor while their own plan is on hold or paused', async () => {
      show(await withComputers('running', [{}, {}, {}, {}, {}]), { computer: 'cloud' });
      expect(machines()).toHaveLength(7);
      expect(labels()).not.toContain('Add a computer');
      for (const state of ['on-hold', 'suspended'] as const) {
        show(await withComputers(state, [{}]), { computer: 'local' });
        expect(labels().some((l) => l.startsWith('Add a'))).toBe(false);
      }
    });

    it('keeps Add a cloud computer, to Billing\'s plan cards, for someone with no plan of their own', async () => {
      show(await withComputers('no-plan', []), { computer: 'local' });
      expect(labels()).toEqual([expect.any(String), '—', 'Add a cloud computer']);
    });
  });

  it('is the menu as the rail was while the account lists none: a plan of their own has no Add', async () => {
    for (const state of ['running', 'personal-team', 'ending', 'on-hold'] as const) {
      show(await mockCloudView(state), { computer: 'local' });
      expect(menu().some((r) => typeof r !== 'string' && r[0].startsWith('Add a'))).toBe(false);
    }
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    expect(machines().map(([label]) => label)).toEqual([expect.any(String), 'My Cloud Computer', 'Acme Cloud Computer']);
  });

  it('marks the button while a computer off screen has a bot waiting, and not for the one on screen', async () => {
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    attention.needs = { 'cloud:team_acme': true };
    expect(button(sidebar())![2]).toBe('attention');
    attention.needs = {};
    expect(button(sidebar())![2]).toBeNull();
  });

  it('makes a bot on a click of +, with every computer shown or one; its menu is a right-click (newMenuItems: what is in it)', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    expect(/<button[^>]*aria-label="New bot"[^>]*>/.exec(sidebar())![0]).not.toContain('aria-haspopup');
    expect(sidebar()).not.toContain('aria-label="New"');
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

  it('has the account alone at its foot, signed in or not, with a blue dot only while a support reply waits', async () => {
    const first = useStore.getInitialState();
    for (const state of ['running', 'signed-out'] as const) {
      show(await mockCloudView(state), { computer: 'local' });
      for (const waiting of [0, 2]) {
        first.supportUnread = waiting;
        try {
          const html = rail();
          const foot = html.slice(html.indexOf('min-h-2 flex-1'));
          const labels = [...foot.matchAll(/<button[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
          expect(labels).toHaveLength(1);
          expect(labels[0]).toMatch(waiting ? /Settings · Support: Unread$/ : /Settings$/);
          expect(foot.includes('data-dot="unread"')).toBe(waiting > 0);
        } finally { first.supportUnread = 0; }
      }
    }
  });

  it('dresses the account as the Dashboard but round, with its 20px icon (the signed-in picture fills the 36px circle), filled as the picked tab while open', async () => {
    const classOf = (b: string) => new Set(/class="([^"]*)"/.exec(b)![1]!.split(' '));
    /** a tab's classes as the rail's foot wears them: a circle, not a rounded square */
    const rounded = (c: Set<string>) => new Set([...c].filter((x) => x !== 'squircle' && x !== 'rounded-control').concat('rounded-full'));
    for (const state of ['running', 'signed-out'] as const) {
      show(await mockCloudView(state), { computer: 'local' });
      const html = rail();
      const at = [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map((m) => m[0]);
      const tag = (b: string) => /<button[^>]*>/.exec(b)![0];
      const dash = at.find((b) => b.includes('aria-label="Dashboard"'))!;
      const account = at.find((b) => /aria-label="[^"]*Settings"/.test(b))!;
      expect(classOf(tag(account))).toEqual(rounded(classOf(tag(dash))));
      expect(account).toMatch(state === 'running' ? /width(="|:)36(px)?/ : /width(="|:)20(px)?/);
    }
    const bots = (html: string) => /<button[^>]*aria-label="Bots"[^>]*>/.exec(html)![0];
    // server rendering reads the store's first state, so that is where the open panel goes
    const first = useStore.getInitialState();
    const rest = { settingsSection: first.settingsSection };
    for (const open of [{ settingsSection: 'general' as const }, { settingsSection: 'billing' as const }]) {
      Object.assign(first, open);
      try {
        const html = rail();
        const on = /<button[^>]*aria-label="[^"]*Settings"[^>]*>/.exec(html)![0];
        expect(classOf(on)).toEqual(rounded(classOf(bots(html))));
      } finally {
        Object.assign(first, rest);
      }
    }
  });

  it('says Settings where nobody is signed in', async () => {
    show(await mockCloudView('signed-out'), { computer: 'local' });
    expect(rail()).toContain('aria-label="Settings"');
  });

  it('keeps this Mac\'s button, search and + in the top strip with one computer, Connect apps at the foot, and no account button in the sidebar', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    // a build without the account service lists this Mac alone: its icon, no All, no Add
    cloudState.supported = false;
    const html = sidebar();
    const strip = html.split('<nav')[0]!;
    expect(strip.match(/<button/g)?.length).toBe(3);
    expect(strip).not.toContain('aria-keyshortcuts="Meta+B Control+B"');
    expect(button(strip)).toEqual([expect.stringMatching(/^Computer: /), 'local', null]);
    expect(strip).toMatch(/class="[^"]*\bpl-6\b/);
    expect(strip).not.toContain('aria-label="Dashboard"');
    expect(strip).toContain('aria-label="Search"');
    expect(strip).not.toContain('aria-label="Home"');
    const foot = html.split('</nav>').at(-1)!;
    expect(foot.match(/<button/g)?.length).toBe(1);
    expect(foot).toMatch(/<button[^>]*>.*Connect apps<\/span>.*<\/button>/);
    const logos = [gmailLogo, slackLogo, notionLogo, githubLogo].map((src) => src.replaceAll("'", '&#x27;'));
    expect([...foot.matchAll(/<img src="([^"]*)"/g)].map((m) => m[1])).toEqual(logos);
    expect(html).not.toMatch(/aria-label="[^"]*Settings"/);
  });

  it('folds the sidebar to a strip of avatars, the window\'s top row having the button to open it again', async () => {
    fold.folded = true;
    try {
      const html = sidebar();
      expect(html).not.toContain('aria-label="Expand sidebar"');
      expect(topRow()).toContain('aria-label="Expand sidebar"');
      expect(html).not.toContain('Connect apps');
      expect(html).not.toContain('aria-label="Search"');
      expect(html).toMatch(/style="width:64px"/);
    } finally {
      fold.folded = false;
    }
    expect(topRow()).not.toContain('aria-label="Expand sidebar"');
    expect(sidebar()).toContain('aria-label="Search"');
  });
});

