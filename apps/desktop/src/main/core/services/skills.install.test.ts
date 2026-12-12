/**
 * A Marketplace skill comes in by its slug: the computer reads appu.bot's skills list, the repository's tree at the
 * pinned commit, then each file under the skill's folder, into the bot's .claude/skills/<folder> with the licence
 * beside it. A failure part way leaves what was there.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const COMMIT = 'c82f95bc9d46711013adb11f692bcd915f559ce0';
const index = {
  version: 1, updatedAt: '2026-12-12', categories: [{ id: 'documents', name: 'Documents' }],
  skills: [
    { slug: 'pdf', folder: 'pdf', name: 'PDF', line: 'Read and make PDFs.', category: 'documents', color: '#E5484D', author: { name: 'Anthropic', url: 'https://github.com/anthropics' }, licence: { name: 'Apache License 2.0', spdx: 'Apache-2.0', file: 'skills/pdf/LICENSE.txt' }, repo: 'anthropics/skills', commit: COMMIT, path: 'skills/pdf', added: '2026-12-08' },
    { slug: 'copywriting', folder: 'copywriting', name: 'Copywriting', line: 'Write copy.', category: 'writing', color: '#6366F1', author: { name: 'Corey' }, licence: { name: 'MIT License', spdx: 'MIT', file: 'LICENSE', notice: 'NOTICE.md' }, repo: 'someone/marketingskills', commit: COMMIT, path: 'skills/copywriting', added: '2026-12-08' },
    { slug: 'broken', folder: 'broken', name: 'Broken', repo: 'someone/broken', commit: COMMIT, path: 'skills/broken' },
  ],
};
const trees: Record<string, { path: string; type: string; mode?: string; size?: number }[]> = {
  'anthropics/skills': [
    { path: 'skills', type: 'tree' }, { path: 'skills/pdf', type: 'tree' },
    { path: 'skills/pdf/SKILL.md', type: 'blob', mode: '100644', size: 40 },
    { path: 'skills/pdf/scripts/fill.py', type: 'blob', mode: '100644', size: 12 },
    { path: 'skills/pdf/LICENSE.txt', type: 'blob', mode: '100644', size: 7 },
    { path: 'skills/pdf/link', type: 'blob', mode: '120000', size: 4 },
    { path: 'skills/docx/SKILL.md', type: 'blob', mode: '100644', size: 40 },
  ],
  'someone/marketingskills': [
    { path: 'LICENSE', type: 'blob', mode: '100644', size: 3 },
    { path: 'NOTICE.md', type: 'blob', mode: '100644', size: 3 },
    { path: 'skills/copywriting/SKILL.md', type: 'blob', mode: '100644', size: 40 },
  ],
  'someone/broken': [{ path: 'skills/broken/README.md', type: 'blob', mode: '100644', size: 3 }],
};
const raw: Record<string, string> = {
  'skills/pdf/SKILL.md': '---\nname: pdf\ndescription: PDFs\n---\n\nUse it.\n',
  'skills/pdf/scripts/fill.py': 'print(1)\n',
  'skills/pdf/LICENSE.txt': 'Apache\n',
  'skills/copywriting/SKILL.md': '---\nname: copywriting\ndescription: Copy\n---\n\nWrite.\n',
  LICENSE: 'MIT\n',
  'NOTICE.md': 'Hi\n',
};
const asked: string[] = [];
let failRaw: string | null = null;
/** appu.bot unreachable (offline, or the site without its list) */
let siteDown = false;
const fakeFetch = (async (input: string | URL | Request) => {
  const url = String(input);
  asked.push(url);
  if (url.startsWith('https://appu.bot/')) {
    if (siteDown) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(index));
  }
  const tree = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/git\/trees\/([0-9a-f]{40})\?recursive=1$/.exec(url);
  if (tree && trees[tree[1]!]) return new Response(JSON.stringify({ sha: tree[2], tree: trees[tree[1]!], truncated: false }));
  const file = /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[0-9a-f]{40}\/(.+)$/.exec(url);
  if (file && file[1] === failRaw) return new Response('nope', { status: 500 });
  if (file && raw[decodeURIComponent(file[1]!)] !== undefined) return new Response(raw[decodeURIComponent(file[1]!)]);
  return new Response('not found', { status: 404 });
}) as typeof fetch;

let core: Core;
let root: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-skill-install-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined, fetch: fakeFetch,
    version: '0.0.0-test', hostName: 'Test', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('adding a Marketplace skill', () => {
  it('writes the skill’s folder at its commit, without links or other folders', async () => {
    const s = core.services;
    const bot = s.bots.create({ name: 'Ada', providerId: 'claude-code' });
    const added = await s.skills.install(bot.id, 'pdf');
    expect(added).toMatchObject({ name: 'pdf', description: 'PDFs', botId: bot.id });
    const dir = join(bot.workspace, '.claude', 'skills', 'pdf');
    expect(readFileSync(join(dir, 'scripts', 'fill.py'), 'utf8')).toBe('print(1)\n');
    expect(readFileSync(join(dir, 'LICENSE.txt'), 'utf8')).toBe('Apache\n');
    expect(existsSync(join(dir, 'link'))).toBe(false);
    expect(readdirSync(join(bot.workspace, '.claude', 'skills'))).toEqual(['pdf']);
    expect(asked.every((u) => u.startsWith('https://appu.bot/') || u.startsWith('https://api.github.com/repos/anthropics/skills/') || u.startsWith(`https://raw.githubusercontent.com/anthropics/skills/${COMMIT}/`))).toBe(true);
    expect(s.skills.list(bot.id).map((k) => k.name)).toEqual(['pdf']);
  });

  it('remembers it came from the Marketplace, by its slug, through an edit too', async () => {
    const s = core.services;
    const bot = s.bots.create({ name: 'Flo', providerId: 'claude-code' });
    expect(await s.skills.install(bot.id, 'pdf')).toMatchObject({ name: 'pdf', source: 'user', marketplace: 'pdf' });
    expect(s.skills.list(bot.id)).toMatchObject([{ name: 'pdf', marketplace: 'pdf' }]);
    s.skills.save(bot.id, 'pdf', 'PDFs', 'Use it, carefully.');
    expect(s.skills.get(bot.id, 'pdf')).toMatchObject({ marketplace: 'pdf', body: 'Use it, carefully.' });
    expect(s.skills.save(bot.id, 'notes', 'Mine', 'Write notes.').marketplace).toBeUndefined();
  });

  it('knows one added before it was marked by its folder and the licence that came with it', () => {
    const s = core.services;
    const bot = s.bots.create({ name: 'Gus', providerId: 'claude-code' });
    expect(s.skills.save(bot.id, 'grill-me', 'Grill', 'Ask.').marketplace).toBeUndefined();
    writeFileSync(join(bot.workspace, '.claude', 'skills', 'grill-me', 'LICENSE'), 'MIT\n');
    expect(s.skills.get(bot.id, 'grill-me').marketplace).toBe('grill-me');
  });

  it('brings a licence kept outside the folder as LICENSE, with its notice', async () => {
    const bot = core.services.bots.create({ name: 'Bea', providerId: 'claude-code' });
    await core.services.skills.install(bot.id, 'copywriting');
    expect(readFileSync(join(bot.workspace, '.claude', 'skills', 'copywriting', 'LICENSE'), 'utf8')).toBe('MIT\n');
    expect(readFileSync(join(bot.workspace, '.claude', 'skills', 'copywriting', 'NOTICE.md'), 'utf8')).toBe('Hi\n');
  });

  it('keeps what was there when a file fails, and leaves nothing half made', async () => {
    const bot = core.services.bots.create({ name: 'Cy', providerId: 'claude-code' });
    await core.services.skills.install(bot.id, 'pdf');
    failRaw = 'skills/pdf/scripts/fill.py';
    await expect(core.services.skills.install(bot.id, 'pdf')).rejects.toMatchObject({ code: 'unavailable' });
    failRaw = null;
    expect(readdirSync(join(bot.workspace, '.claude', 'skills'))).toEqual(['pdf']);
    expect(readFileSync(join(bot.workspace, '.claude', 'skills', 'pdf', 'scripts', 'fill.py'), 'utf8')).toBe('print(1)\n');
  });

  it('adds a skill from the list shipped with the app when the site can’t be reached', async () => {
    siteDown = true;
    try {
      const bot = core.services.bots.create({ name: 'Eve', providerId: 'claude-code' });
      const added = await core.services.skills.install(bot.id, 'pdf');
      expect(added).toMatchObject({ name: 'pdf', botId: bot.id });
      expect(readFileSync(join(bot.workspace, '.claude', 'skills', 'pdf', 'LICENSE.txt'), 'utf8')).toBe('Apache\n');
      expect(asked).toContain(`https://api.github.com/repos/anthropics/skills/git/trees/${COMMIT}?recursive=1`);
    } finally {
      siteDown = false;
    }
  });

  it('refuses a slug that isn’t listed, a bad one, or a folder without SKILL.md', async () => {
    const bot = core.services.bots.create({ name: 'Di', providerId: 'claude-code' });
    await expect(core.services.skills.install(bot.id, 'nope')).rejects.toMatchObject({ code: 'not_found' });
    await expect(core.services.skills.install(bot.id, '../x')).rejects.toMatchObject({ code: 'invalid_params' });
    await expect(core.services.skills.install(bot.id, 'broken')).rejects.toMatchObject({ code: 'invalid_params' });
    expect(existsSync(join(bot.workspace, '.claude', 'skills', 'broken'))).toBe(false);
  });
});
