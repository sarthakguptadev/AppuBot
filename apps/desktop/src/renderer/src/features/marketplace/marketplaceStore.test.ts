import { describe, expect, it, vi } from 'vitest';

vi.mock('../../lib/store', () => ({ ui: { openPage: vi.fn() } }));

const { categoryChips, filterSkills, marketItemFromId, openMarketItem, setMarketTab, useMarketplace } = await import('./marketplaceStore');
const { ui } = await import('../../lib/store');

const COMMIT = 'c82f95bc9d46711013adb11f692bcd915f559ce0';
const skill = (slug: string, category: string, added: string, name = slug) => ({
  slug, folder: slug, name, line: name + ' things', about: [], category, color: '#123456', author: { name: 'Ann' }, licence: { name: 'MIT', spdx: 'MIT', file: 'LICENSE' },
  repo: 'a/b', commit: COMMIT, path: 'skills/' + slug, added,
});
const skills = { updatedAt: '', categories: [{ id: 'documents', name: 'Documents' }, { id: 'design', name: 'Design' }, { id: 'writing', name: 'Writing' }], skills: [skill('pdf', 'documents', '2026-12-08', 'PDF'), skill('docx', 'documents', '2026-12-08'), skill('taste', 'design', '2026-12-09')] };

describe('the Marketplace', () => {
  it('finds skills by any of their words and category, newest first', () => {
    expect(filterSkills(skills, '', '').map((s) => s.slug)).toEqual(['taste', 'pdf', 'docx']);
    expect(filterSkills(skills, 'pdf things', '').map((s) => s.slug)).toEqual(['pdf']);
    expect(filterSkills(skills, '', 'documents').map((s) => s.slug)).toEqual(['pdf', 'docx']);
    expect(filterSkills(skills, 'ann', 'design').map((s) => s.slug)).toEqual(['taste']);
  });

  it('chips only the categories that hold something, with their counts', () => {
    expect(categoryChips('skills', null, skills)).toEqual([{ id: 'documents', name: 'Documents', count: 2 }, { id: 'design', name: 'Design', count: 1 }]);
    expect(categoryChips('bots', null, skills)).toEqual([]);
  });

  it('opens a site Add on its tab with its sheet, and nothing for a bad one', () => {
    useMarketplace.setState({ tab: 'bots', query: 'x', category: 'email', open: null });
    openMarketItem('skill:pdf');
    expect(useMarketplace.getState()).toMatchObject({ tab: 'skills', query: '', category: '', open: { kind: 'skill', slug: 'pdf' } });
    expect(ui.openPage).toHaveBeenCalledWith('marketplace');
    expect(marketItemFromId('bot:../x')).toBeNull();
    expect(marketItemFromId('app:gmail')).toBeNull();
  });

  it('starts a tab on all of it', () => {
    useMarketplace.setState({ tab: 'bots', category: 'email' });
    setMarketTab('skills');
    expect(useMarketplace.getState()).toMatchObject({ tab: 'skills', category: '' });
  });
});
