/** The Marketplace's All: the recommended apps, then some of each kind, and a search's matches in each. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { bundledDirectoryIndex, bundledSkillsIndex, type AppConnection, type AppToolkit } from '@appubot/protocol';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../lib/i18n';
import { RECOMMENDED } from '../apps/appsData';

const app = (slug: string): AppToolkit => ({ slug, name: `App ${slug}`, description: `${slug} things`, categories: [], authKind: 'oauth' });
const POPULAR = ['gmail', 'googlecalendar', 'slack', 'notion', 'github', 'googledrive'].map(app);
const DIRECTORY = [...POPULAR, ...['asana', 'trello', 'airtable', 'zoom'].map(app)];

// server rendering reads a store's first state, so each of these is a plain object here
const h = vi.hoisted(() => ({
  ui: { connections: null as unknown, starting: {}, afterSignIn: null },
  apps: 'ready' as 'ready' | 'loading' | 'failed',
  bots: { index: null as unknown, failed: false },
  skills: { index: null as unknown, failed: false },
}));
vi.mock('../apps/appsData', async (orig) => ({
  ...(await orig<typeof import('../apps/appsData')>()),
  useAppsLive: () => {},
  useAppsUi: <T,>(sel: (s: typeof h.ui) => T): T => sel(h.ui),
  useCatalog: (q: { slugs?: string[]; search?: string }) => ({
    toolkits: h.apps !== 'ready' ? [] : q.slugs ? POPULAR : DIRECTORY.filter((a) => !q.search || a.name.includes(q.search)),
    categories: [], loading: h.apps === 'loading', error: h.apps === 'failed' ? 'no' : undefined, hasMore: false, loadMore: () => {}, reload: () => {},
  }),
}));
vi.mock('../../lib/directory', () => {
  const store = (of: () => unknown) => (sel?: (s: unknown) => unknown) => (sel ? sel(of()) : of());
  return { useDirectory: store(() => h.bots), useSkillsIndex: store(() => h.skills), refreshDirectory: () => {}, refreshSkills: () => {}, directoryBot: () => {} };
});

const connected = (slug: string): AppConnection => ({ connectedAccountId: `c_${slug}`, slug, status: 'ACTIVE' }) as AppConnection;

describe('All', () => {
  let render: (query?: string) => { heading: string; items: string[]; html: string }[];
  let page: (query?: string) => string;
  beforeAll(async () => {
    (globalThis as { window?: unknown }).window ??= { addEventListener() {}, removeEventListener() {}, location: { search: '' } };
    const { AllTab } = await import('./AllTab');
    page = (query = '') => renderToStaticMarkup(createElement(AllTab, { query }));
    render = (query = '') => page(query).split('<section').slice(1).map((html) => ({
      heading: /<h2[^>]*>(?:<svg.*?<\/svg>)?([^<]*)<\/h2>/.exec(html)![1]!,
      items: [...html.matchAll(/class="mk-open" aria-label="([^"]*)"/g)].map((m) => m[1]!),
      html,
    }));
  }, 30_000);
  beforeEach(() => {
    h.ui.connections = [];
    h.apps = 'ready';
    h.bots = { index: bundledDirectoryIndex(), failed: false };
    h.skills = { index: bundledSkillsIndex(), failed: false };
  });

  it('shows the recommended apps, then six of each kind with the way to all of them', () => {
    const [recommended, ...kinds] = render();
    expect(recommended).toMatchObject({ heading: 'Recommended', items: ['App gmail', 'App googlecalendar', 'App slack', 'App notion'] });
    expect(recommended!.html).toContain('View all: Recommended');
    expect(kinds.map((s) => s.heading)).toEqual(['Apps', 'Bots', 'Skills']);
    for (const s of kinds) { expect(s.items).toHaveLength(6); expect(s.html).toContain('View all'); }
    // no app twice
    expect(kinds[0]!.items[0]).toBe('App github');
  });

  it('says what a bot can do in an app that has our own line, and shows the others’ description', () => {
    const [recommended] = render();
    expect(recommended!.html).toContain('Read, search, draft and send email');
    expect(recommended!.html).not.toContain('gmail things');
    expect(page('trello')).toContain('trello things');
    for (const slug of RECOMMENDED) expect(t(`marketplace.does.${slug}`), slug).not.toBe(`marketplace.does.${slug}`);
  });

  it('leaves connected apps out of the recommended ones; they say Added among the apps', () => {
    h.ui.connections = [connected('gmail'), connected('slack')];
    const [recommended, apps] = render();
    expect(recommended!.items).toEqual(['App googlecalendar', 'App notion', 'App github', 'App googledrive']);
    expect(apps!.items.slice(0, 2)).toEqual(['App gmail', 'App slack']);
    expect(apps!.html.match(/Added/g)).toHaveLength(2);
  });

  it('shows what a search matches by kind, leaving out the kinds with nothing', () => {
    const found = render('asana');
    expect(found.map((s) => s.heading)).toEqual(['Apps']);
    expect(found[0]!.items).toEqual(['App asana']);
    expect(found[0]!.html).not.toContain('View all');
    const none = page('zzzqq');
    expect(none).toContain('Nothing found');
    expect(none).toContain('Clear');
  });

  it('says in its own section what could not be read, and once when nothing could', () => {
    h.apps = 'failed';
    const apps = render().find((s) => s.heading === 'Apps')!;
    expect(apps.html).toContain('Try again');
    expect(render().find((s) => s.heading === 'Bots')!.items).toHaveLength(6);
    h.bots = { index: null, failed: true };
    h.skills = { index: null, failed: true };
    expect(page().match(/Try again/g)).toHaveLength(1);
  });

  it('ends every row in a button: Connect or Reconnect for an app, Add for a bot or a skill', () => {
    h.ui.connections = [{ ...connected('asana'), status: 'EXPIRED' } as AppConnection];
    const words = Object.fromEntries(render().map((s) => [s.heading, [...s.html.matchAll(/class="mk-btn[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1])]));
    expect(words).toEqual({
      Recommended: Array(4).fill('Connect'), Apps: ['Connect', 'Connect', 'Reconnect', 'Connect', 'Connect', 'Connect'],
      Bots: Array(6).fill('Add'), Skills: Array(6).fill('Add'),
    });
  });

  it('holds the place of what is on its way', () => {
    h.apps = 'loading';
    const [recommended, apps] = render();
    expect(recommended!.html).toContain('aria-busy="true"');
    expect(apps!.html).toContain('aria-busy="true"');
  });
});
