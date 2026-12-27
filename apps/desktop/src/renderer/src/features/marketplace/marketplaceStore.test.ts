import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/store', () => ({ ui: { openPage: vi.fn() } }));

const { botsFromMarket, botsWithSkill, clearMarketSearch, skillSheetState, categoryChips, filterSkills, marketItemFromId, openMarketApps, openMarketItem, openMarketSheet, setMarketCategory, setMarketQuery, setMarketTab, useMarketplace } = await import('./marketplaceStore');
const { ui } = await import('../../lib/store');

const COMMIT = 'c82f95bc9d46711013adb11f692bcd915f559ce0';
const skill = (slug: string, category: string, added: string, name = slug) => ({
  slug, folder: slug, name, line: name + ' things', about: [], category, color: '#123456', author: { name: 'Ann' }, licence: { name: 'MIT', spdx: 'MIT', file: 'LICENSE' },
  repo: 'a/b', commit: COMMIT, path: 'skills/' + slug, added,
});
const skills = { updatedAt: '', categories: [{ id: 'documents', name: 'Documents' }, { id: 'design', name: 'Design' }, { id: 'writing', name: 'Writing' }], skills: [skill('pdf', 'documents', '2026-12-08', 'PDF'), skill('docx', 'documents', '2026-12-08'), skill('taste', 'design', '2026-12-09')] };

describe('the Marketplace', () => {
  it('opens on All', () => {
    expect(useMarketplace.getInitialState()).toMatchObject({ tab: 'all', query: '', category: '', open: null });
  });

  it('finds skills by any of their words and category, newest first', () => {
    expect(filterSkills(skills, '', '').map((s) => s.slug)).toEqual(['taste', 'pdf', 'docx']);
    expect(filterSkills(skills, 'pdf things', '').map((s) => s.slug)).toEqual(['pdf']);
    expect(filterSkills(skills, '', 'documents').map((s) => s.slug)).toEqual(['pdf', 'docx']);
    expect(filterSkills(skills, 'ann', 'design').map((s) => s.slug)).toEqual(['taste']);
  });

  it('knows which bots have a skill from the Marketplace, by its slug', () => {
    const k = (botId: string, name: string, marketplace?: string) => ({ name, description: '', path: '', source: 'user' as const, botId, updatedAt: 1, ...(marketplace ? { marketplace } : {}) });
    const list = [k('bot_a', 'pdf', 'pdf'), k('bot_b', 'pdf'), k('bot_c', 'pdf', 'pdf'), k('bot_a', 'docx', 'docx')];
    expect(botsWithSkill(list, 'pdf')).toEqual(['bot_a', 'bot_c']);
    expect(botsWithSkill(list, 'taste')).toEqual([]);
  });

  it('knows which bots were added from a Marketplace bot, the first added first', () => {
    const b = (id: string, createdAt: number, marketplace?: string) => ({ id, name: id, createdAt, ...(marketplace ? { marketplace } : {}) }) as unknown as import('@appubot/protocol').Bot;
    const list = [b('late', 3, 'news-brief'), b('mine', 1), b('early', 2, 'news-brief'), b('other', 4, 'job-scout')];
    expect(botsFromMarket(list, 'news-brief').map((x) => x.id)).toEqual(['early', 'late']);
    expect(botsFromMarket(list, 'pdf')).toEqual([]);
  });

  it('waits for the skills list before saying a skill is not in it', () => {
    expect(skillSheetState(true, { loading: true, failed: false, read: false })).toBe('skill');
    expect(skillSheetState(false, { loading: false, failed: false, read: false })).toBe('loading');
    expect(skillSheetState(false, { loading: true, failed: true, read: true })).toBe('loading');
    expect(skillSheetState(false, { loading: false, failed: true, read: true })).toBe('failed');
    expect(skillSheetState(false, { loading: false, failed: false, read: true })).toBe('missing');
  });

  it('clears the search and the category together', () => {
    useMarketplace.setState({ query: 'pdf', category: 'design' });
    clearMarketSearch();
    expect(useMarketplace.getState()).toMatchObject({ query: '', category: '' });
  });

  it('chips only the categories that hold something, with their counts', () => {
    expect(categoryChips('skills', null, skills)).toEqual([{ id: 'documents', name: 'Documents', count: 2 }, { id: 'design', name: 'Design', count: 1 }]);
    expect(categoryChips('bots', null, skills)).toEqual([]);
    expect(categoryChips('all', null, skills)).toEqual([]);
  });

  it('opens a site Add on its tab with its sheet, and nothing for a bad one', () => {
    useMarketplace.setState({ tab: 'bots', query: 'x', category: 'email', open: null });
    openMarketItem('skill:pdf');
    expect(useMarketplace.getState()).toMatchObject({ tab: 'skills', query: '', category: '', open: { kind: 'skill', slug: 'pdf' } });
    expect(ui.openPage).toHaveBeenCalledWith('marketplace');
    expect(marketItemFromId('bot:../x')).toBeNull();
    expect(marketItemFromId('app:gmail')).toBeNull();
  });

  it('opens Connect apps as the Marketplace\'s Apps: every app, or the connected ones', () => {
    useMarketplace.setState({ tab: 'bots', query: 'x', category: 'email', open: { kind: 'bot', slug: 'ledger' }, appsView: 'browse', appsAdd: false });
    vi.mocked(ui.openPage).mockClear();
    openMarketApps();
    expect(useMarketplace.getState()).toMatchObject({ tab: 'apps', query: '', category: '', appsView: 'browse', open: null, appsAdd: false });
    expect(ui.openPage).toHaveBeenCalledWith('marketplace');
    openMarketApps({ view: 'connected' });
    expect(useMarketplace.getState()).toMatchObject({ tab: 'apps', appsView: 'connected', open: null });
  });

  it('opens a link to one app on its sheet, adding it only when asked and only that app', () => {
    openMarketApps({ view: 'connected', slug: 'gmail' });
    expect(useMarketplace.getState()).toMatchObject({ tab: 'apps', appsView: 'browse', open: { kind: 'app', slug: 'gmail' }, appsAdd: false });
    openMarketApps({ slug: 'gmail', add: true });
    expect(useMarketplace.getState()).toMatchObject({ open: { kind: 'app', slug: 'gmail' }, appsAdd: true });
    openMarketApps({ add: true });
    expect(useMarketplace.getState()).toMatchObject({ open: null, appsAdd: false });
    openMarketApps({ slug: 'gmail', add: true });
    openMarketSheet(null);
    expect(useMarketplace.getState().appsAdd).toBe(false);
  });

  it('leaves the connected apps for a search or a category', () => {
    openMarketApps({ view: 'connected' });
    setMarketQuery(' ');
    expect(useMarketplace.getState().appsView).toBe('connected');
    setMarketQuery('slack');
    expect(useMarketplace.getState().appsView).toBe('browse');
    openMarketApps({ view: 'connected' });
    setMarketCategory('crm');
    expect(useMarketplace.getState()).toMatchObject({ appsView: 'browse', category: 'crm' });
  });

  it('starts a tab on all of it', () => {
    useMarketplace.setState({ tab: 'bots', category: 'email' });
    setMarketTab('skills');
    expect(useMarketplace.getState()).toMatchObject({ tab: 'skills', category: '' });
  });

  it('goes back to all of a kind when its chip is pressed again', () => {
    useMarketplace.setState({ tab: 'apps', query: 'mail', category: 'crm', appsView: 'connected' });
    setMarketTab('apps');
    expect(useMarketplace.getState()).toMatchObject({ tab: 'apps', query: 'mail', category: '', appsView: 'browse' });
  });
});
