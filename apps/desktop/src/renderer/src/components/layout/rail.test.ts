/**
 * The rail at the window's left edge: AppuBot's icon, every computer to switch to (the one on screen filled, with its
 * connection's dot), Add a cloud computer without a plan of their own, then Chat with us and who is signed in
 * (Settings and the account in its menu). The sidebar's top strip keeps only search and +, and Connect apps is a full-width pill at its foot
 * with four apps' logos after its name. With two computers or more the strip starts with the name of the one on screen
 * (its menu holds that computer's own things), and a computer off screen with a bot waiting carries the attention dot.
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
  /** the rail's computer buttons, in order: [aria-label, current, dot] */
  const computers = (html: string) => [...html.split(/<ul[^>]*>/)[1]!.split('</ul>')[0]!.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attrs, body]) => [
    /aria-label="([^"]*)"/.exec(attrs!)?.[1], attrs!.includes('aria-current="true"'), /data-dot="([^"]*)"/.exec(body!)?.[1] ?? null,
  ]);
  const show = (view: CloudAccountView, on: { computer: 'local' | 'cloud'; team?: string }) => {
    Object.assign(cloudState, { view, supported: true });
    Object.assign(link, { computer: on.computer, team: on.team });
    attention.needs = {};
  };
  /** the sidebar's top strip, and the computer's name button in it: [aria-label, what it reads, its classes] */
  const strip = (html: string) => html.split('<nav')[0]!;
  const nameButton = (html: string) => {
    const m = /<button([^>]*aria-haspopup="menu"[^>]*)>(.*?)<\/button>/.exec(strip(html));
    return m ? { label: /aria-label="([^"]*)"/.exec(m[1]!)?.[1], text: m[2]!.replace(/<[^>]*>/g, ''), classes: /class="([^"]*)"/.exec(m[1]!)?.[1] ?? '' } : null;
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

  describe('where the account lists more computers of the person\'s own', () => {
    type Mock = import('../../dev/mockCloud').MockComputer;
    const withComputers = async (state: Parameters<typeof import('../../dev/mockCloud').mockCloudView>[0], list: Partial<Mock>[]): Promise<CloudAccountView> => {
      vi.resetModules();
      const m = await import('../../dev/mockCloud');
      return { ...m.mockCloudView(state), computers: list.map((c, i) => m.mockComputerView({ id: `ws_${i + 1}`, name: `Box ${i + 1}`, plan: 'starter', interval: 'monthly', phase: 'asleep', paired: true, ...c })) };
    };

    it('lists each after the first cloud computer and before a team\'s, and ends with Add a computer', async () => {
      show(await withComputers('personal-team', [{ name: 'Research' }, { name: 'Client work' }]), { computer: 'cloud', team: 'c:ws_1' });
      const list = computers(rail());
      expect(list.map(([label]) => label)).toEqual([expect.any(String), expect.any(String), 'Research', 'Client work', 'Acme Cloud Computer', 'Add a computer']);
      expect(list.map(([, current]) => current)).toEqual([false, false, true, false, false, false]);
      expect(list[2]![2]).toBe('success');
      // the one on screen is named in the top strip, by the name it was given
      expect(nameButton(sidebar())).toMatchObject({ text: 'Research', label: 'Research' });
    });

    it('greys the one being set up, marks one on hold and one with a bot waiting', async () => {
      show(await withComputers('running', [{ phase: 'on-hold' }, {}, { phase: 'provisioning', paired: false }]), { computer: 'cloud' });
      attention.needs = { 'cloud:c:ws_2': true };
      const html = rail();
      expect(computers(html).map(([label, , dot]) => [label, dot])).toEqual([[expect.any(String), null], [expect.any(String), 'success'], ['Box 1', 'attention'], ['Box 2 · Needs you', 'attention'], ['Box 3', null], ['Add a computer', null]]);
      expect(/<button[^>]*aria-label="Box 3"[^>]*>/.exec(html)![0]).toContain('disabled');
      attention.needs = {};
    });

    it('has no + at the most a person may hold, nor while their own plan is on hold or paused', async () => {
      show(await withComputers('running', [{}, {}, {}, {}, {}]), { computer: 'cloud' });
      expect(computers(rail())).toHaveLength(7);
      expect(rail()).not.toContain('Add a computer');
      for (const state of ['on-hold', 'suspended'] as const) {
        show(await withComputers(state, [{}]), { computer: 'local' });
        expect(rail()).not.toContain('aria-label="Add a');
      }
    });

    it('keeps Add a cloud computer, to Billing\'s plan cards, for someone with no plan of their own', async () => {
      show(await withComputers('no-plan', []), { computer: 'local' });
      expect(computers(rail()).map(([label]) => label)).toEqual([expect.any(String), 'Add a cloud computer']);
    });
  });

  it('is the rail as it was while the account lists none: a plan of their own has no +', async () => {
    for (const state of ['running', 'personal-team', 'ending', 'on-hold'] as const) {
      show(await mockCloudView(state), { computer: 'local' });
      expect(rail()).not.toContain('aria-label="Add a');
    }
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    expect(computers(rail()).map(([label]) => label)).toEqual([expect.any(String), 'My Cloud Computer', 'Acme Cloud Computer']);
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
      const foot = rail().split('</ul>').at(-1)!;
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

  it('marks a computer off screen that has a bot waiting, and never the one on screen', async () => {
    show(await mockCloudView('personal-team'), { computer: 'cloud' });
    attention.needs = { local: true, cloud: true, 'cloud:team_acme': true };
    const list = computers(rail());
    expect(list.map(([, , dot]) => dot)).toEqual(['attention', 'success', 'attention']);
    expect(list[0]![0]).toMatch(/ · Needs you$/);
    expect(list[1]![0]).not.toMatch(/Needs you/);
    attention.needs = {};
    expect(computers(rail()).map(([, , dot]) => dot)).toEqual([null, 'success', null]);
  });

  it('names the computer on screen at the left of the top strip once there are two or more', async () => {
    const view = await mockCloudView('personal-team');
    show(view, { computer: 'local' });
    const mac = nameButton(sidebar())!;
    expect(mac.text).toBe('This Mac');
    // a control in a strip that drags the window, with the strip's fills and the keyboard's ring
    expect(mac.classes).toContain('no-drag');
    expect(mac.classes).toContain('focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]');
    expect(mac.classes).toContain('hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)]');
    expect(mac.classes).toContain('min-w-0');
    expect(strip(sidebar()).match(/<button/g)?.length).toBe(3);
    // it leads the strip, before search
    expect(strip(sidebar()).indexOf('aria-haspopup="menu"')).toBeLessThan(strip(sidebar()).indexOf('aria-label="Search"'));
    show(view, { computer: 'cloud' });
    expect(nameButton(sidebar())).toMatchObject({ text: 'Cloud', label: expect.stringMatching(/Cloud Computer$/) });
    show(view, { computer: 'cloud', team: 'team_acme' });
    expect(nameButton(sidebar())).toMatchObject({ text: 'Acme', label: 'Acme Cloud Computer' });
  });

  it('starts the named strip clear of macOS\'s traffic lights, and on the roster\'s edge elsewhere', async () => {
    show(await mockCloudView('personal-team'), { computer: 'local' });
    expect(strip(sidebar())).toMatch(/class="[^"]*\bps-5\b/);
    // the same window on Windows: its own word for this computer, and no room kept for traffic lights
    const w = (globalThis as unknown as { window: { location: { search: string } } }).window;
    w.location.search = '?platform=win32';
    vi.resetModules();
    try {
      const win = renderToStaticMarkup(createElement((await import('./Sidebar')).Sidebar));
      expect(strip(win)).toMatch(/class="[^"]*\bps-1\.5\b/);
      expect(nameButton(win)?.text).toBe('This PC');
    } finally {
      w.location.search = '';
      vi.resetModules();
    }
  });

  it('keeps only search and + in the top strip with one computer, Connect apps at the foot, and no account or computer button in the sidebar', async () => {
    show(await mockCloudView('running'), { computer: 'local' });
    // a build without the account service lists this Mac alone
    cloudState.supported = false;
    const html = sidebar();
    const strip = html.split('<nav')[0]!;
    expect(strip.match(/<button/g)?.length).toBe(2);
    expect(strip).toContain('aria-label="Search"');
    expect(strip).not.toContain('aria-label="Home"');
    expect(strip).toMatch(/class="[^"]*\bpl-6\b/);
    expect(html).not.toContain('Computer:');
    const foot = html.split('</nav>').at(-1)!;
    expect(foot.match(/<button/g)?.length).toBe(1);
    expect(foot).toMatch(/<button[^>]*>.*Connect apps<\/span>.*<\/button>/);
    const logos = [gmailLogo, slackLogo, notionLogo, githubLogo].map((src) => src.replaceAll("'", '&#x27;'));
    expect([...foot.matchAll(/<img src="([^"]*)"/g)].map((m) => m[1])).toEqual(logos);
    expect(html).not.toMatch(/aria-label="[^"]*Settings"/);
  });
});
