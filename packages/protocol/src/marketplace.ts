/**
 * The Marketplace: every bot and skill on appu.bot, shown in the app's Marketplace page and added from there or from the
 * site's Add. Bots come from the directory (`botFile.ts`: https://appu.bot/directory/index.json and each bot's
 * `.appubot` file); skills from https://appu.bot/skills/index.json, each an open-source skill folder on GitHub at a
 * pinned commit, which the computer fetches itself (`skills.install`).
 *
 * The site hands an Add to the apps two ways: the desktop app's `appubot://marketplace/add?bot=<slug>` (or
 * `?skill=<slug>`) and the web app's `https://appu.bot/app/?bot=<slug>` (or `?skill=`). Either only opens the
 * item in the Marketplace; nothing is added until the person presses Add there.
 */
import { z } from 'zod';
import { BOT_SLUG, parseBotFile, parseDirectoryIndex, type BotFile, type DirectoryIndex } from './botFile';
import bundledBots from './marketplaceBots.json';
import bundledSkills from './marketplaceSkills.json';
import { SITE_URL } from './hosts';

export const SKILLS_INDEX_URL = SITE_URL + '/skills/index.json';
/** an index bigger than this isn't one */
export const SKILLS_INDEX_BYTES_MAX = 2 * 1024 * 1024;

/** A skill's slug on the site (`/skills/<slug>`) */
export const SKILL_SLUG = /^[a-z0-9-]{2,48}$/;
/** A skill's folder name (what `.claude/skills/<folder>` and its SKILL.md call it) */
export const SKILL_FOLDER = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** A GitHub repository: owner/name */
export const GITHUB_REPO = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
/** A full commit sha */
export const GIT_COMMIT = /^[0-9a-f]{40}$/;
/** A path inside a repository: relative, no `..` or empty parts ('' is the root) */
export const REPO_PATH = /^(?:[A-Za-z0-9._ -]+(?:\/[A-Za-z0-9._ -]+)*)?$/;

/** A file's path inside a skill: any name a computer can save (no backslash, control or Windows-reserved character) */
const FILE_PATH = /^[^\\\x00-\x1f:*?"<>|]{1,400}$/;

/** At most this many files and bytes are written for one skill. */
export const SKILL_INSTALL_FILES_MAX = 2500;
export const SKILL_INSTALL_BYTES_MAX = 48 * 1024 * 1024;

const oneLine = (max: number) => z.string().transform((s) => s.replace(/\s+/g, ' ').trim()).pipe(z.string().max(max));
const safePath = z.string().max(300).refine((p) => REPO_PATH.test(p) && !p.split('/').some((x) => x === '.' || x === '..'));
const httpsUrl = z.string().max(300).regex(/^https:\/\/[^\s"'<>]+$/);

export const MarketSkillSchema = z.object({
  slug: z.string().regex(SKILL_SLUG),
  folder: z.string().regex(SKILL_FOLDER),
  name: oneLine(60).pipe(z.string().min(1)),
  /** one line: what it does */
  line: oneLine(200).catch(''),
  /** a few short paragraphs */
  about: z.array(z.string().max(2000)).max(8).catch([]),
  category: z.string().max(40).catch('other'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).catch('#6b6b70'),
  author: z.object({ name: oneLine(80).catch(''), url: httpsUrl.nullish().catch(undefined) }).catch({ name: '' }),
  /** its licence file, and a notice file the licence asks to keep with it (both paths in the repository) */
  licence: z.object({ name: oneLine(80).catch(''), spdx: z.string().max(40).catch(''), file: safePath.catch(''), notice: safePath.optional().catch(undefined) }).catch({ name: '', spdx: '', file: '' }),
  repo: z.string().regex(GITHUB_REPO),
  commit: z.string().regex(GIT_COMMIT),
  /** the skill's folder in the repo ('' when SKILL.md is at its root) */
  path: safePath,
  added: z.string().max(20).catch(''),
});
export type MarketSkill = z.infer<typeof MarketSkillSchema>;

export const MarketCategorySchema = z.object({ id: z.string().max(40), name: oneLine(40) });
export type MarketCategory = z.infer<typeof MarketCategorySchema>;

export interface SkillsIndex {
  updatedAt: string;
  categories: MarketCategory[];
  skills: MarketSkill[];
}

/** Reads the skills' list: a skill or category that doesn't read is left out rather than failing the rest. */
export function parseSkillsIndex(raw: unknown): SkillsIndex {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (o.version !== 1 || !Array.isArray(o.skills)) throw new Error('not a skills index');
  const keep = <T>(list: unknown, schema: z.ZodType<T>): T[] => (Array.isArray(list) ? list.flatMap((v) => { const r = schema.safeParse(v); return r.success ? [r.data] : []; }) : []);
  const seen = new Set<string>();
  return {
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt.slice(0, 40) : '',
    categories: keep(o.categories, MarketCategorySchema),
    skills: keep(o.skills, MarketSkillSchema).filter((s) => (seen.has(s.slug) ? false : (seen.add(s.slug), true))),
  };
}

let bundled: SkillsIndex | null = null;
/**
 * The skills' list shipped with the app (`marketplaceSkills.json`, the site's /skills/index.json when this version was
 * made): what Skills shows and `skills.install` reads until the site's copy answers, so neither needs the site.
 */
export function bundledSkillsIndex(): SkillsIndex {
  return (bundled ??= parseSkillsIndex(bundledSkills));
}

/** The site's list over the shipped one: the site's when it is as new or newer, the shipped one when it isn't. */
export function newerSkillsIndex(site: SkillsIndex | null | undefined): SkillsIndex {
  const base = bundledSkillsIndex();
  return site && site.skills.length && site.updatedAt >= base.updatedAt ? site : base;
}

let bots: DirectoryIndex | null = null;
/**
 * The bots' list shipped with the app (`marketplaceBots.json`: the site's /bots/index.json and each bot's file when this
 * version was made), under the site's own the same way as the skills.
 */
export function bundledDirectoryIndex(): DirectoryIndex {
  return (bots ??= parseDirectoryIndex(bundledBots.index));
}

/** The site's bots over the shipped ones: the site's when it is as new or newer. */
export function newerDirectoryIndex(site: DirectoryIndex | null | undefined): DirectoryIndex {
  const base = bundledDirectoryIndex();
  return site && site.bots.length && site.updatedAt >= base.updatedAt ? site : base;
}

/** A shipped bot's file, by its slug (null for one the app wasn't shipped with). */
export function bundledBotFile(slug: string): BotFile | null {
  const raw = (bundledBots.files as Record<string, unknown>)[slug];
  return raw && BOT_SLUG.test(slug) ? parseBotFile(raw) : null;
}

/** One thing in the Marketplace: a bot or a skill, by its slug. */
export type MarketItem = { kind: 'bot' | 'skill'; slug: string };

const slugOk = (kind: MarketItem['kind'], slug: string) => (kind === 'bot' ? BOT_SLUG : SKILL_SLUG).test(slug);

/**
 * An Add link for the desktop app as the item it names: `appubot://marketplace/add?bot=<slug>` or `?skill=<slug>`
 * (and `appubot://directory/add?slug=<slug>`, a bot). Null for any other link or a slug that isn't one.
 */
export function marketplaceLink(url: string): MarketItem | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'appubot:') return null;
  // the host and the path (some platforms fold the host into the path)
  const path = (u.host + u.pathname).replace(/^\/+|\/+$/g, '').toLowerCase();
  if (path === 'directory/add') {
    const slug = u.searchParams.get('slug') ?? '';
    return BOT_SLUG.test(slug) ? { kind: 'bot', slug } : null;
  }
  if (path !== 'marketplace/add') return null;
  return marketItemOf(u.searchParams);
}

/** The item a web app address asks for (`?bot=<slug>` or `?skill=<slug>`); null when it asks for none or a bad one. */
export function marketItemOf(q: URLSearchParams): MarketItem | null {
  const bot = q.get('bot');
  const skill = q.get('skill');
  if (bot !== null && skill !== null) return null;
  if (bot !== null) return slugOk('bot', bot) ? { kind: 'bot', slug: bot } : null;
  if (skill !== null) return slugOk('skill', skill) ? { kind: 'skill', slug: skill } : null;
  return null;
}

/** The desktop app's Add link for an item. */
export const marketplaceAddLink = (item: MarketItem): string => `appubot://marketplace/add?${item.kind}=${encodeURIComponent(item.slug)}`;
/** The web app's address for an item. */
export const marketplaceWebLink = (item: MarketItem): string => `${SITE_URL}/app/?${item.kind}=${encodeURIComponent(item.slug)}`;

/**
 * An Add the site handed to the web app before sign-in (localStorage, the site and the web app share appu.bot): the
 * item and when. The web app takes it once it is on a computer, within `PENDING_ADD_MS`.
 */
export const PENDING_ADD_KEY = 'appubot:marketplace:add';
export const PENDING_ADD_MS = 30 * 60_000;

export function pendingAddOf(raw: string | null, now = Date.now()): MarketItem | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as { kind?: unknown; slug?: unknown; at?: unknown };
    if ((o.kind !== 'bot' && o.kind !== 'skill') || typeof o.slug !== 'string' || typeof o.at !== 'number') return null;
    if (!(now - o.at >= 0 && now - o.at <= PENDING_ADD_MS)) return null;
    return slugOk(o.kind, o.slug) ? { kind: o.kind, slug: o.slug } : null;
  } catch { return null; }
}

/**
 * Which of a repository's files make the skill, from GitHub's tree of the commit: the blobs under its folder, by their
 * path inside it (symlinks and submodules left out). Null when the folder has no SKILL.md, too many files or too many
 * bytes.
 */
export function skillFilesOf(tree: readonly { path: string; type: string; mode?: string; size?: number }[], folder: string): { path: string; size: number }[] | null {
  const prefix = folder ? folder.replace(/\/+$/, '') + '/' : '';
  const files = tree
    .filter((t) => t.type === 'blob' && t.mode !== '120000' && t.path.startsWith(prefix))
    .map((t) => ({ path: t.path.slice(prefix.length), size: Math.max(0, Number(t.size ?? 0)) }))
    .filter((f) => f.path && FILE_PATH.test(f.path) && !f.path.split('/').some((x) => !x || x === '.' || x === '..' || x === '.git'));
  if (!files.some((f) => f.path === 'SKILL.md')) return null;
  if (files.length > SKILL_INSTALL_FILES_MAX) return null;
  if (files.reduce((n, f) => n + f.size, 0) > SKILL_INSTALL_BYTES_MAX) return null;
  return files;
}
