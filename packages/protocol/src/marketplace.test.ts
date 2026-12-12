import { describe, expect, it } from 'vitest';
import { PENDING_ADD_MS, marketItemOf, marketplaceAddLink, marketplaceLink, marketplaceWebLink, parseSkillsIndex, pendingAddOf, skillFilesOf } from './marketplace';

const COMMIT = 'c82f95bc9d46711013adb11f692bcd915f559ce0';
const skill = { slug: 'pdf', folder: 'pdf', name: 'PDF', line: 'PDFs.', category: 'documents', color: '#E5484D', author: { name: 'Anthropic', url: 'https://github.com/anthropics' }, licence: { name: 'Apache', spdx: 'Apache-2.0', file: 'skills/pdf/LICENSE.txt' }, repo: 'anthropics/skills', commit: COMMIT, path: 'skills/pdf', added: '2026-12-08' };

describe('the skills list', () => {
  it('keeps the skills that read and drops the rest', () => {
    const index = parseSkillsIndex({
      version: 1, updatedAt: 'x', categories: [{ id: 'documents', name: 'Documents' }],
      skills: [skill, { ...skill, slug: 'pdf' }, { ...skill, slug: 'evil', repo: 'a/b/c' }, { ...skill, slug: 'up', path: '../etc' }, { ...skill, slug: 'sha', commit: 'main' }, { ...skill, slug: 'docx', color: 'red' }],
    });
    expect(index.skills.map((s) => s.slug)).toEqual(['pdf', 'docx']);
    expect(index.skills[1]!.color).toBe('#6b6b70');
  });
  it('refuses something that isn’t one', () => {
    expect(() => parseSkillsIndex({ version: 2, skills: [] })).toThrow();
    expect(() => parseSkillsIndex(null)).toThrow();
  });
});

describe('Add links', () => {
  it('reads the desktop app’s link for a bot or a skill', () => {
    expect(marketplaceLink('appubot://marketplace/add?bot=news-brief')).toEqual({ kind: 'bot', slug: 'news-brief' });
    expect(marketplaceLink('appubot://marketplace/add/?skill=pdf&x=1')).toEqual({ kind: 'skill', slug: 'pdf' });
    expect(marketplaceLink('APPUBOT://Marketplace/Add?skill=seo-audit')).toEqual({ kind: 'skill', slug: 'seo-audit' });
    expect(marketplaceLink('appubot://directory/add?slug=job-scout')).toEqual({ kind: 'bot', slug: 'job-scout' });
  });
  it('drops anything else', () => {
    for (const bad of [
      'appubot://marketplace/add', 'appubot://marketplace/add?bot=', 'appubot://marketplace/add?bot=a', 'appubot://marketplace/add?bot=News',
      'appubot://marketplace/add?skill=../x', 'appubot://marketplace/add?bot=a-b&skill=c-d', 'appubot://marketplace/remove?bot=news-brief',
      'https://marketplace/add?bot=news-brief', 'appubot://apps/open?app=gmail', 'not a url',
    ]) expect(marketplaceLink(bad), bad).toBeNull();
  });
  it('makes the links the site sends, and reads the web app’s address', () => {
    expect(marketplaceAddLink({ kind: 'skill', slug: 'pdf' })).toBe('appubot://marketplace/add?skill=pdf');
    expect(marketplaceLink(marketplaceAddLink({ kind: 'bot', slug: 'news-brief' }))).toEqual({ kind: 'bot', slug: 'news-brief' });
    expect(marketplaceWebLink({ kind: 'bot', slug: 'news-brief' })).toBe('https://appu.bot/app/?bot=news-brief');
    expect(marketItemOf(new URLSearchParams('?bot=news-brief'))).toEqual({ kind: 'bot', slug: 'news-brief' });
    expect(marketItemOf(new URLSearchParams('?app=gmail'))).toBeNull();
  });
});

describe('an Add saved for after sign-in', () => {
  const now = 1_000_000_000;
  it('is taken while fresh', () => {
    expect(pendingAddOf(JSON.stringify({ kind: 'skill', slug: 'pdf', at: now - 1000 }), now)).toEqual({ kind: 'skill', slug: 'pdf' });
  });
  it('is dropped when stale, from the future, or not one', () => {
    expect(pendingAddOf(JSON.stringify({ kind: 'skill', slug: 'pdf', at: now - PENDING_ADD_MS - 1 }), now)).toBeNull();
    expect(pendingAddOf(JSON.stringify({ kind: 'skill', slug: 'pdf', at: now + 5000 }), now)).toBeNull();
    expect(pendingAddOf(JSON.stringify({ kind: 'app', slug: 'pdf', at: now }), now)).toBeNull();
    expect(pendingAddOf('{', now)).toBeNull();
    expect(pendingAddOf(null, now)).toBeNull();
  });
});

describe('a skill’s files in its repository', () => {
  const tree = [
    { path: 'skills/pdf', type: 'tree' },
    { path: 'skills/pdf/SKILL.md', type: 'blob', mode: '100644', size: 10 },
    { path: 'skills/pdf/a/b.py', type: 'blob', mode: '100644', size: 10 },
    { path: 'skills/pdf/link', type: 'blob', mode: '120000', size: 3 },
    { path: 'skills/pdf/sub', type: 'commit' },
    { path: 'skills/pdfx/SKILL.md', type: 'blob', mode: '100644', size: 10 },
  ];
  it('takes the blobs under the folder only', () => {
    expect(skillFilesOf(tree, 'skills/pdf')).toEqual([{ path: 'SKILL.md', size: 10 }, { path: 'a/b.py', size: 10 }]);
  });
  it('needs a SKILL.md and stays within the caps', () => {
    expect(skillFilesOf(tree, 'skills/none')).toBeNull();
    expect(skillFilesOf([{ path: 'SKILL.md', type: 'blob', size: 96 * 1024 * 1024 }], '')).toBeNull();
    expect(skillFilesOf(Array.from({ length: 2600 }, (_, i) => ({ path: i ? `f${i}` : 'SKILL.md', type: 'blob', size: 1 })), '')).toBeNull();
  });
});
