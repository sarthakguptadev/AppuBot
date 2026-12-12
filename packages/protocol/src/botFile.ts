/**
 * The bot file (`appubot.bot/v1`, saved as `<name>.appubot`): one bot as it can be shared with someone else. It
 * carries what the bot is (its name, look, what it does, its instructions, skills and routines) and what it would like
 * (an agent and model, its apps, computer use, an approval level), never what belongs to the person who made it: no
 * memory, About you, chats or threads, Vault items, keys or tokens, chat-service links, files or the computer's own
 * paths. `botFileFrom` is the one place a file is made, and it strips all of that; `parseBotFile` reads one back
 * and keeps only the fields below, each capped.
 *
 * Adding a bot from a file never takes what it asks for on trust: the person's own agent and model are used (the
 * suggested ones only when they have them), routines arrive paused and the approval level starts at Ask.
 */
import { z } from 'zod';
import { APPROVAL_LEVELS, approvalLevel, type ApprovalLevel } from './approvals';
import { CHARACTER_BODY_CHARS, CHARACTER_BODY_MAX, CHARACTER_NAME_MAX, CharacterFaceSchema, type Character } from './characters';
import { BOT_COLORS, BotShape, currentBotColor, type Bot, type Routine } from './entities';

export const BOT_FILE_FORMAT = 'appubot.bot/v1';
export const BOT_FILE_EXTENSION = 'appubot';
export const BOT_FILE_MIME = 'application/vnd.appubot.bot+json';
/** a bot file bigger than this isn't one */
export const BOT_FILE_BYTES_MAX = 512 * 1024;

export const BOT_FILE_NAME_MAX = 40;
export const BOT_FILE_DESCRIPTION_MAX = 160;
export const BOT_FILE_ABOUT_MAX = 4000;
export const BOT_FILE_INSTRUCTIONS_MAX = 20_000;
export const BOT_FILE_SKILLS_MAX = 30;
export const BOT_FILE_SKILL_NAME_MAX = 64;
export const BOT_FILE_SKILL_DESCRIPTION_MAX = 300;
export const BOT_FILE_SKILL_BODY_MAX = 20_000;
export const BOT_FILE_ROUTINES_MAX = 30;
export const BOT_FILE_ROUTINE_NAME_MAX = 80;
export const BOT_FILE_ROUTINE_PROMPT_MAX = 4000;
export const BOT_FILE_APPS_MAX = 30;
export const BOT_FILE_TAGS_MAX = 5;

/** The directory's categories, in the order its chips show them. */
export const BOT_CATEGORIES = ['productivity', 'email', 'research', 'finance', 'shopping', 'careers', 'marketing', 'developer', 'personal'] as const;
export type BotCategory = (typeof BOT_CATEGORIES)[number];

/** A directory slug: what `appubot://directory/add?slug=…` and `https://appu.bot/directory/<slug>.appubot` name. */
export const BOT_SLUG = /^[a-z0-9-]{2,48}$/;
/** An app (its toolkit slug, as the apps catalogue names it). */
export const BOT_FILE_APP = /^[a-z0-9][a-z0-9_-]{0,63}$/;
/** A bot's version: major.minor.patch. */
export const BOT_FILE_VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;

/** A plain 5-field cron expression (numbers, `*`, `,`, `-`, `/` only): nothing else is a routine's schedule here. */
export function plainCronOf(v: string): string {
  const s = v.trim().replace(/\s+/g, ' ');
  const fields = s.split(' ');
  if (fields.length !== 5) return '';
  return fields.every((f) => /^(\*|\d{1,2})([-,/](\*|\d{1,2}))*$/.test(f)) ? s : '';
}

const oneLine = (max: number) => z.string().transform((s) => s.replace(/\s+/g, ' ').trim()).pipe(z.string().max(max));
const text = (max: number) => z.string().transform((s) => s.replace(/\r\n?/g, '\n').trim()).pipe(z.string().max(max));

export const BotFileSkillSchema = z.object({
  name: oneLine(BOT_FILE_SKILL_NAME_MAX).pipe(z.string().min(1)),
  description: oneLine(BOT_FILE_SKILL_DESCRIPTION_MAX).default(''),
  /** its SKILL.md, without the front matter (name and description are above) */
  body: text(BOT_FILE_SKILL_BODY_MAX).pipe(z.string().min(1)),
});
export type BotFileSkill = z.infer<typeof BotFileSkillSchema>;

export const BotFileRoutineSchema = z.object({
  name: oneLine(BOT_FILE_ROUTINE_NAME_MAX).pipe(z.string().min(1)),
  prompt: text(BOT_FILE_ROUTINE_PROMPT_MAX).pipe(z.string().min(1)),
  /** 5-field cron, in the time zone of the computer it runs on */
  schedule: z.string().refine((s) => plainCronOf(s) !== '', 'not a plain 5-field cron expression').transform(plainCronOf),
  deliverTo: z.enum(['thread', 'notify']).default('notify'),
});
export type BotFileRoutine = z.infer<typeof BotFileRoutineSchema>;

/** A custom silhouette (never a picture: a photo is the person's own) */
export const BotFileCharacterSchema = z.object({
  name: oneLine(CHARACTER_NAME_MAX).pipe(z.string().min(1)),
  body: z.string().min(1).max(CHARACTER_BODY_MAX).regex(CHARACTER_BODY_CHARS),
  face: CharacterFaceSchema,
});
export type BotFileCharacter = z.infer<typeof BotFileCharacterSchema>;

export const BotFileLookSchema = z.object({
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).overwrite(currentBotColor).catch(BOT_COLORS[1]),
  shape: BotShape.catch('circle'),
  character: BotFileCharacterSchema.optional().catch(undefined),
});
export type BotFileLook = z.infer<typeof BotFileLookSchema>;

export const BotFileAuthorSchema = z.object({
  name: oneLine(60).pipe(z.string().min(1)),
  /** an X handle, without the @ */
  x: z.string().regex(/^[A-Za-z0-9_]{1,15}$/).optional().catch(undefined),
  url: z.string().max(200).regex(/^https:\/\/[^\s"'<>]+$/).optional().catch(undefined),
});
export type BotFileAuthor = z.infer<typeof BotFileAuthorSchema>;

export const BotFileSchema = z.object({
  format: z.literal(BOT_FILE_FORMAT),
  /** the bot's own version (major.minor.patch), raised by its author with each update */
  version: z.string().regex(BOT_FILE_VERSION).default('1.0.0'),
  name: oneLine(BOT_FILE_NAME_MAX).pipe(z.string().min(1)),
  look: BotFileLookSchema.default({ color: BOT_COLORS[1], shape: 'circle' }),
  /** one line: what it does */
  description: oneLine(BOT_FILE_DESCRIPTION_MAX).default(''),
  /** a longer description for its page and the preview */
  about: text(BOT_FILE_ABOUT_MAX).default(''),
  /** its guide: the bot's own standing instructions */
  instructions: text(BOT_FILE_INSTRUCTIONS_MAX).default(''),
  skills: z.array(BotFileSkillSchema).max(BOT_FILE_SKILLS_MAX).default([]),
  routines: z.array(BotFileRoutineSchema).max(BOT_FILE_ROUTINES_MAX).default([]),
  /** the agent and model it was made on: a suggestion, used only where the person has them */
  suggested: z.object({
    agent: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/).optional().catch(undefined),
    model: z.string().max(120).regex(/^[\w.:/@[\]-]+$/).optional().catch(undefined),
  }).default({}),
  /** the apps it works with, each by its id (the toolkit slug) */
  apps: z.array(z.object({ id: z.string().regex(BOT_FILE_APP) })).max(BOT_FILE_APPS_MAX).default([]),
  /** it uses the computer's screen, mouse and keyboard */
  computerUse: z.boolean().default(false),
  /** the approval level it was made for; a bot added from a file always starts at Ask */
  approval: z.enum(APPROVAL_LEVELS as unknown as [ApprovalLevel, ...ApprovalLevel[]]).catch('ask').default('ask'),
  category: z.enum(BOT_CATEGORIES).optional().catch(undefined),
  tags: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,23}$/)).max(BOT_FILE_TAGS_MAX).optional().catch(undefined),
  author: BotFileAuthorSchema.optional().catch(undefined),
});
export type BotFile = z.infer<typeof BotFileSchema>;
export type BotFileInput = z.input<typeof BotFileSchema>;

/** Why a file couldn't be read. */
export class BotFileError extends Error {
  constructor(readonly reason: 'empty' | 'too-large' | 'not-json' | 'not-a-bot-file' | 'newer' | 'invalid', detail?: string) {
    super(detail ? reason + ': ' + detail : reason);
    this.name = 'BotFileError';
  }
}

/** Reads a bot file's text (or its parsed JSON). Anything not in the schema is dropped; throws `BotFileError`. */
export function parseBotFile(raw: string | unknown): BotFile {
  let data: unknown = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) throw new BotFileError('empty');
    if (new TextEncoder().encode(raw).length > BOT_FILE_BYTES_MAX) throw new BotFileError('too-large');
    try { data = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw new BotFileError('not-json'); }
  }
  const format = data && typeof data === 'object' ? (data as { format?: unknown }).format : undefined;
  if (typeof format !== 'string' || !format.startsWith('appubot.bot/')) throw new BotFileError('not-a-bot-file');
  if (format !== BOT_FILE_FORMAT) throw new BotFileError('newer');
  const parsed = BotFileSchema.safeParse(data);
  if (!parsed.success) throw new BotFileError('invalid', parsed.error.issues[0]?.path.join('.'));
  return parsed.data;
}

/* ---------- making a file: the sanitiser ---------- */

const REMOVED = '[removed]';

/**
 * Keys, tokens and other secrets that turn up pasted into instructions or a skill. Each pattern is one kind; a match is
 * replaced with `[removed]` wherever it stands.
 */
const SECRET_PATTERNS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-|or-|live_|test_)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:rk|pk|sk)_(?:live|test)_[A-Za-z0-9]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{40,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{35}\b/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}\b/g,
  /\b[MN][A-Za-z0-9_-]{23,25}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\bhf_[A-Za-z0-9]{30,}/g,
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bAC[0-9a-f]{32}\b/g,
  /\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{16,}/g,
  /https:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[^\s"'<>)]+/g,
  /https:\/\/(?:ptb\.|canary\.)?discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>)]+/g,
  /https:\/\/api\.telegram\.org\/bot[^\s"'<>)]+/g,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{20,}/g,
  /(\b(?:api[_-]?key|apikey|secret|token|password|passwd|pwd|access[_-]?key|client[_-]?secret|auth)\b["']?\s*[:=]\s*["']?)[^\s"',;&#]{8,}/gi,
  /(https?:\/\/[^\s:@/"'<>]+:)[^\s@/"'<>]+(@)/g,
  /([?&](?:key|api_key|apikey|token|access_token|secret|sig|signature|password)=)[^\s&#"'<>)]+/gi,
];

/**
 * A home folder anywhere in the text, as written on macOS, Linux or Windows (`/Users/ada/…`, `/home/ada/…`,
 * `C:\Users\Ada\…`, `/root/…`), becomes `~`, so neither the person's name on the computer nor its layout leaves it.
 */
const HOME_PATHS: readonly RegExp[] = [
  /\/(?:Users|home)\/[^\s/\\"'<>]+/g,
  /\b[A-Za-z]:[\\/]+(?:Users|Documents and Settings)[\\/]+[^\s\\/"'<>]+/gi,
  /\/root(?=[\s/"'<>]|$)/g,
  /\/var\/folders\/[^\s"'<>]+/g,
];

export interface BotFileScrubOptions {
  /** the bot's own folder and anything else of this computer's to cut out (`bot.workspace`, the data folder) */
  paths?: readonly string[];
  /** words that are the person's own and never leave (their name, their email): each is cut out wherever it stands */
  words?: readonly string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&');

/** One text with every secret, home folder and named path or word taken out. */
export function scrubBotText(s: string, opts: BotFileScrubOptions = {}): string {
  let out = s;
  for (const p of [...(opts.paths ?? [])].filter((p) => p.trim().length > 1).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRe(p), 'g'), '~/AppuBot');
  }
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, (...m: unknown[]) => {
      const groups = m.slice(1, -2).filter((g): g is string => typeof g === 'string');
      return groups.length === 2 ? groups[0] + REMOVED + groups[1] : groups.length === 1 ? groups[0] + REMOVED : REMOVED;
    });
  }
  for (const re of HOME_PATHS) out = out.replace(re, '~');
  for (const w of (opts.words ?? []).filter((w) => w.trim().length >= 3)) {
    out = out.replace(new RegExp(escapeRe(w.trim()), 'gi'), REMOVED);
  }
  return out;
}

/** What `botFileFrom` reads: the bot and what it keeps, as the computer's ordinary calls return them. */
export interface BotFileSource {
  bot: Bot;
  /** its own skills, with their text (`skills.get`); a shared or built-in skill isn't the bot's */
  skills?: readonly { name: string; description?: string; body?: string; source?: string }[];
  /** the computer's routines; only this bot's travel */
  routines?: readonly Routine[];
  /** the character it wears, if any (a picture never travels) */
  character?: Character;
  /** the apps it works with (toolkit slugs) */
  apps?: readonly string[];
  about?: string;
  author?: BotFileAuthor;
  category?: BotCategory;
  tags?: readonly string[];
  version?: string;
}

const cut = (s: string, max: number) => (s.length > max ? s.slice(0, max) : s);

/**
 * The bot file for one bot. Only the fields of `BotFileSchema` are read from what's given (nothing else of the bot,
 * its memory, chats, Vault, channels or files is ever looked at), and every text goes through `scrubBotText`: keys and
 * tokens, the bot's folder and home folders are taken out. The result parses as a `BotFile`.
 */
export function botFileFrom(src: BotFileSource, opts: BotFileScrubOptions = {}): BotFile {
  const { bot } = src;
  const scrub = (s: string | undefined) => scrubBotText(s ?? '', { ...opts, paths: [...(opts.paths ?? []), bot.workspace].filter(Boolean) });
  const character = src.character && !src.character.photo && src.character.id === bot.characterId
    ? { name: cut(scrub(src.character.name).trim() || 'Character', CHARACTER_NAME_MAX), body: src.character.body, face: src.character.face }
    : undefined;
  const skills = (src.skills ?? [])
    .filter((s) => s.source !== 'bundled' && s.body?.trim())
    .slice(0, BOT_FILE_SKILLS_MAX)
    .map((s) => ({
      name: cut(scrub(s.name).replace(/\s+/g, ' ').trim(), BOT_FILE_SKILL_NAME_MAX),
      description: cut(scrub(s.description).replace(/\s+/g, ' ').trim(), BOT_FILE_SKILL_DESCRIPTION_MAX),
      body: cut(scrub(stripFrontMatter(s.body ?? '')).trim(), BOT_FILE_SKILL_BODY_MAX),
    }))
    .filter((s) => s.name && s.body);
  const routines = (src.routines ?? [])
    .filter((r) => r.botId === bot.id && plainCronOf(r.schedule))
    .slice(0, BOT_FILE_ROUTINES_MAX)
    .map((r) => ({
      name: cut(scrub(r.name).replace(/\s+/g, ' ').trim(), BOT_FILE_ROUTINE_NAME_MAX),
      prompt: cut(scrub(r.prompt).trim(), BOT_FILE_ROUTINE_PROMPT_MAX),
      schedule: plainCronOf(r.schedule),
      deliverTo: r.deliverTo,
    }))
    .filter((r) => r.name && r.prompt);
  const apps = [...new Set((src.apps ?? []).map((a) => a.toLowerCase()).filter((a) => BOT_FILE_APP.test(a)))].slice(0, BOT_FILE_APPS_MAX);
  const file: BotFileInput = {
    format: BOT_FILE_FORMAT,
    version: src.version ?? '1.0.0',
    name: cut(scrub(bot.name).replace(/\s+/g, ' ').trim() || 'Bot', BOT_FILE_NAME_MAX),
    look: { color: bot.color, shape: bot.shape, ...(character ? { character } : {}) },
    description: cut(scrub(bot.job).replace(/\s+/g, ' ').trim(), BOT_FILE_DESCRIPTION_MAX),
    about: cut(scrub(src.about).trim(), BOT_FILE_ABOUT_MAX),
    instructions: cut(scrub(bot.instructions).trim(), BOT_FILE_INSTRUCTIONS_MAX),
    skills,
    routines,
    suggested: { agent: bot.providerId, ...(bot.modelId ? { model: bot.modelId } : {}) },
    apps: apps.map((id) => ({ id })),
    computerUse: bot.computerUse,
    approval: approvalLevel(bot.modeId) ?? 'ask',
    ...(src.category ? { category: src.category } : {}),
    ...(src.tags?.length ? { tags: src.tags.slice(0, BOT_FILE_TAGS_MAX) } : {}),
    ...(src.author ? { author: src.author } : {}),
  };
  return BotFileSchema.parse(file);
}

/** A SKILL.md's text without its front matter (the file carries name and description on their own). */
function stripFrontMatter(body: string): string {
  return body.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
}

/** The file's text as it is saved: pretty JSON, keys in the schema's order. */
export function botFileText(file: BotFile): string {
  return JSON.stringify(file, null, 2) + '\n';
}

/** A file name for it: `news-brief.appubot`. */
export function botFileName(file: Pick<BotFile, 'name'>): string {
  const base = file.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  return (base || 'bot') + '.' + BOT_FILE_EXTENSION;
}

/** The directory's address for a slug's file; null for a slug that isn't one. */
export function directoryBotFileUrl(slug: string, site = 'https://appu.bot'): string | null {
  return BOT_SLUG.test(slug) ? site + '/directory/' + slug + '.' + BOT_FILE_EXTENSION : null;
}

/** An `appubot://directory/add?slug=…` link's slug; null for any other link or a slug that isn't one. */
export function directoryLinkSlug(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'appubot:') return null;
  // host `directory`, path `/add` (some platforms fold the host into the path)
  const path = (u.host + u.pathname).replace(/^\/+|\/+$/g, '').toLowerCase();
  if (path !== 'directory/add') return null;
  const slug = u.searchParams.get('slug') ?? '';
  return BOT_SLUG.test(slug) ? slug : null;
}

/* ---------- the directory's list (https://appu.bot/directory/index.json) ---------- */

export const DIRECTORY_INDEX_URL = 'https://appu.bot/directory/index.json';
/** the same list where the Marketplace reads it (the site serves both) */
export const BOTS_INDEX_URL = 'https://appu.bot/bots/index.json';
/** an index bigger than this isn't one */
export const DIRECTORY_INDEX_BYTES_MAX = 8 * 1024 * 1024;

const siteUrl = z.string().max(500).refine((u) => { try { return new URL(u).origin === 'https://appu.bot'; } catch { return false; } });

export const DirectoryBotSchema = z.object({
  slug: z.string().regex(BOT_SLUG),
  name: oneLine(BOT_FILE_NAME_MAX).pipe(z.string().min(1)),
  description: oneLine(BOT_FILE_DESCRIPTION_MAX).catch(''),
  category: z.string().max(40).catch('productivity'),
  tags: z.array(z.string().max(24)).max(BOT_FILE_TAGS_MAX).catch([]),
  look: z.object({
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).overwrite(currentBotColor).catch(BOT_COLORS[1]),
    shape: BotShape.optional().catch(undefined),
    /** a shape's name as the first index wrote it */
    character: z.unknown().optional(),
  }).transform(({ color, shape, character }) => ({ color, shape: shape ?? BotShape.catch('circle').parse(character) })).catch({ color: BOT_COLORS[1], shape: 'circle' as const }),
  author: z.object({
    name: oneLine(60).catch(''),
    x: z.string().regex(/^[A-Za-z0-9_]{1,15}$/).nullish().catch(undefined),
    url: z.string().max(200).regex(/^https:\/\/[^\s"'<>]+$/).nullish().catch(undefined),
    official: z.boolean().optional().catch(undefined),
  }).catch({ name: '' }),
  version: z.string().max(20).catch(''),
  routines: z.array(z.object({ name: oneLine(BOT_FILE_ROUTINE_NAME_MAX), schedule: z.string().max(100) })).max(BOT_FILE_ROUTINES_MAX).catch([]),
  apps: z.array(z.string().regex(BOT_FILE_APP)).max(BOT_FILE_APPS_MAX).catch([]),
  approval: z.enum(APPROVAL_LEVELS as unknown as [ApprovalLevel, ...ApprovalLevel[]]).catch('ask'),
  adds: z.number().int().nonnegative().catch(0),
  publishedAt: z.string().max(40).catch(''),
  updatedAt: z.string().max(40).catch(''),
  cover: siteUrl.nullish().catch(undefined),
});
export type DirectoryBot = z.infer<typeof DirectoryBotSchema>;

export const DirectoryCategorySchema = z.object({ id: z.string().max(40), name: oneLine(40), count: z.number().int().nonnegative().catch(0) });
export type DirectoryCategory = z.infer<typeof DirectoryCategorySchema>;

export interface DirectoryIndex {
  updatedAt: string;
  categories: DirectoryCategory[];
  bots: DirectoryBot[];
}

/**
 * Reads the directory's list: a bot or category that doesn't read is left out rather than failing the rest, and a
 * bot's own file is always fetched by its slug (`directoryBotFileUrl`), never by an address the list gives.
 */
export function parseDirectoryIndex(raw: unknown): DirectoryIndex {
  const o = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  if (typeof o.version !== 'number' || o.version !== 1 || !Array.isArray(o.bots)) throw new BotFileError('invalid', 'index');
  const keep = <T>(list: unknown, schema: z.ZodType<T>): T[] => (Array.isArray(list) ? list.flatMap((v) => { const r = schema.safeParse(v); return r.success ? [r.data] : []; }) : []);
  const bots = keep(o.bots, DirectoryBotSchema);
  const seen = new Set<string>();
  return {
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt.slice(0, 40) : '',
    categories: keep(o.categories, DirectoryCategorySchema),
    bots: bots.filter((b) => (seen.has(b.slug) ? false : (seen.add(b.slug), true))),
  };
}
