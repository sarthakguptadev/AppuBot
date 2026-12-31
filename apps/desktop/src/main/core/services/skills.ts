/** Skills: <workspace>/.claude/skills/<name>/SKILL.md with YAML frontmatter (name, description). */
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import {
  SKILLS_INDEX_BYTES_MAX, SKILLS_INDEX_URL, SKILL_INSTALL_BYTES_MAX, SKILL_SLUG, bundledSkillsIndex, newerSkillsIndex, parseSkillsIndex, skillFilesOf, slugify,
  type Bot, type MarketSkill, type Skill, type SkillsIndex,
} from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { notFound, RpcError } from '../util';
import { userFilesOf, type UserFiles } from '../userFiles';
import { writeFileAtomic } from '../store';

const TAUGHT_MARKER = '.appubot-taught';
/** in a skill added from the Marketplace: which one it is (its slug, repository and commit) */
const MARKETPLACE_MARKER = '.appubot-marketplace';

let shippedByFolder: Map<string, MarketSkill> | null = null;
/**
 * The Marketplace skill a folder holds: the one its marker names, or, for one added before the marker was written, a
 * skill of the shipped list with that folder name whose licence file came along (what `install` always wrote).
 */
function marketplaceOf(files: UserFiles, dir: string, name: string): string | undefined {
  try {
    const slug = (JSON.parse(files.ownSync(join(dir, MARKETPLACE_MARKER)).toString('utf8')) as { slug?: unknown }).slug;
    if (typeof slug === 'string' && SKILL_SLUG.test(slug)) return slug;
  } catch { /* none, or unreadable */ }
  shippedByFolder ??= new Map(bundledSkillsIndex().skills.map((k) => [k.folder, k]));
  const k = shippedByFolder.get(name);
  if (!k?.licence.file) return undefined;
  const licence = k.path && k.licence.file.startsWith(k.path + '/') ? k.licence.file.slice(k.path.length + 1) : 'LICENSE';
  return existsSync(join(dir, ...licence.split('/'))) ? k.slug : undefined;
}

export function skillSlug(name: string): string {
  const s = slugify(name).slice(0, 64);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(s)) throw new RpcError('invalid_params', `Invalid skill name: ${name}`);
  return s;
}

function yamlString(s: string): string {
  return JSON.stringify(s.replace(/\s+/g, ' ').trim());
}

export function parseSkillMd(raw: string): { name?: string; description: string; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(raw);
  if (!m) return { description: '', body: raw };
  const fm: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!kv) continue;
    let v = kv[2]!.trim();
    if (v.startsWith('"') && v.endsWith('"')) { try { v = JSON.parse(v) as string; } catch { v = v.slice(1, -1); } }
    else if (v.startsWith("'") && v.endsWith("'")) v = v.slice(1, -1).replace(/''/g, "'");
    fm[kv[1]!] = v;
  }
  return { name: fm.name, description: fm.description ?? '', body: m[2] ?? '' };
}

export function renderSkillMd(name: string, description: string, body: string): string {
  const clean = parseSkillMd(body); // tolerate a body that already has frontmatter
  return `---\nname: ${name}\ndescription: ${yamlString(description || clean.description || name)}\n---\n\n${clean.body.trim()}\n`;
}

const FETCH_TIMEOUT_MS = 30_000;
/** files fetched at once while a skill comes in */
const AT_ONCE = 12;

/** One answer as bytes, refused past `max` (what it says it is, then what came). */
async function bytesOf(f: typeof fetch, url: string, max: number, headers: Record<string, string> = {}): Promise<Uint8Array> {
  const res = await f(url, { headers: { 'user-agent': 'AppuBot', ...headers }, redirect: 'follow', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new Error('too large');
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > max) throw new Error('too large');
  return buf;
}

const githubPath = (p: string) => p.split('/').map(encodeURIComponent).join('/');

export class SkillsService {
  constructor(private ctx: CoreCtx) {}

  private dir(bot: Bot): string { return join(bot.workspace, '.claude', 'skills'); }

  private read(bot: Bot, name: string, withBody: boolean): Skill | undefined {
    const dir = join(this.dir(bot), name);
    const file = join(dir, 'SKILL.md');
    if (!existsSync(file)) return undefined;
    const files = userFilesOf(this.ctx.deps);
    const raw = files.ownSync(file).toString('utf8');
    const p = parseSkillMd(raw);
    const taught = existsSync(join(dir, TAUGHT_MARKER));
    const marketplace = taught ? undefined : marketplaceOf(files, dir, name);
    return {
      name, description: p.description, path: file,
      source: taught ? 'taught' : 'user',
      ...(marketplace ? { marketplace } : {}),
      botId: bot.id, updatedAt: Math.round(statSync(file).mtimeMs),
      ...(withBody ? { body: p.body.trim() } : {}),
    };
  }

  list(botId?: string): Skill[] {
    const bots = botId ? [this.ctx.s.bots.require(botId)] : this.ctx.s.bots.list();
    const out: Skill[] = [];
    for (const bot of bots) {
      const d = this.dir(bot);
      if (!existsSync(d)) continue;
      for (const name of readdirSync(d)) {
        try { const s = this.read(bot, name, false); if (s) out.push(s); } catch { /* ignore broken skill */ }
      }
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  get(botId: string, name: string): Skill {
    const s = this.read(this.ctx.s.bots.require(botId), skillSlug(name), true);
    if (!s) throw notFound('Skill', name);
    return s;
  }

  save(botId: string, name: string, description: string, body: string, source: 'taught' | 'user' = 'user'): Skill {
    const bot = this.ctx.s.bots.require(botId);
    const slug = skillSlug(name);
    const dir = join(this.dir(bot), slug);
    mkdirSync(dir, { recursive: true });
    writeFileAtomic(join(dir, 'SKILL.md'), renderSkillMd(slug, description, body));
    if (source === 'taught') writeFileSync(join(dir, TAUGHT_MARKER), new Date().toISOString());
    const s = this.read(bot, slug, true)!;
    this.ctx.bus.emit('skill.updated', s);
    return s;
  }

  /**
   * A Marketplace skill (`skills.install`): its entry in appu.bot's list (or the one shipped with the app), then its folder at the pinned commit from
   * GitHub (the tree, then each file), written beside the bot's other skills under a temporary name and swapped in
   * whole, so a failure leaves what was there. A licence kept outside the folder comes along as LICENSE, with its notice.
   */
  async install(botId: string, slug: string): Promise<Skill> {
    const bot = this.ctx.s.bots.require(botId);
    if (!SKILL_SLUG.test(slug)) throw new RpcError('invalid_params', `Invalid skill: ${slug}`);
    const f = this.ctx.deps.fetch ?? fetch;
    // the site's list when it answers, else (or for a skill it lacks) the one shipped with the app
    let site: SkillsIndex | null = null;
    try {
      site = parseSkillsIndex(JSON.parse(new TextDecoder().decode(await bytesOf(f, SKILLS_INDEX_URL, SKILLS_INDEX_BYTES_MAX))));
    } catch { /* offline, or the site without its list: the shipped one */ }
    const skill: MarketSkill | undefined = newerSkillsIndex(site).skills.find((x) => x.slug === slug) ?? bundledSkillsIndex().skills.find((x) => x.slug === slug);
    if (!skill) throw notFound('Skill', slug);
    const { repo, commit, path, folder } = skill;
    let files: { path: string; size: number }[] | null;
    try {
      const tree = JSON.parse(new TextDecoder().decode(await bytesOf(f, `https://api.github.com/repos/${repo}/git/trees/${commit}?recursive=1`, 8 * 1024 * 1024, { accept: 'application/vnd.github+json' }))) as { tree?: { path: string; type: string; mode?: string; size?: number }[]; truncated?: boolean };
      if (!Array.isArray(tree.tree) || tree.truncated) throw new Error('no tree');
      files = skillFilesOf(tree.tree, path);
    } catch (e) {
      throw new RpcError('unavailable', `Couldn’t reach the skill on GitHub: ${(e as Error).message}`);
    }
    if (!files) throw new RpcError('invalid_params', `${skill.name} can’t be added: its folder is missing SKILL.md or is too large.`);
    const inFolder = (p: string) => !path || p.startsWith(path + '/');
    // the licence (and a notice it asks to keep) from outside the folder, beside the skill under their own names
    const outside = (from: string | undefined, to: string) => (from && !inFolder(from) && !files!.some((x) => x.path === to) ? [{ from, to }] : []);
    const extra = [...outside(skill.licence.file, 'LICENSE'), ...outside(skill.licence.notice, skill.licence.notice?.split('/').pop() ?? 'NOTICE')];

    const root = this.dir(bot);
    mkdirSync(root, { recursive: true });
    const temp = join(root, `.${folder}.adding-${randomBytes(4).toString('hex')}`);
    let total = 0;
    try {
      const raw = (p: string) => `https://raw.githubusercontent.com/${repo}/${commit}/${githubPath(p)}`;
      const jobs = [
        ...files.map((x) => ({ from: path ? `${path}/${x.path}` : x.path, to: x.path })),
        ...extra,
      ];
      for (let i = 0; i < jobs.length; i += AT_ONCE) {
        // every file of a batch settles before the next (or before a failure clears the folder, so none lands after)
        const done = await Promise.allSettled(jobs.slice(i, i + AT_ONCE).map(async (j) => {
          const bytes = await bytesOf(f, raw(j.from), SKILL_INSTALL_BYTES_MAX);
          total += bytes.byteLength;
          if (total > SKILL_INSTALL_BYTES_MAX) throw new Error('too large');
          const out = join(temp, ...j.to.split('/'));
          mkdirSync(dirname(out), { recursive: true });
          writeFileSync(out, bytes);
        }));
        const failed = done.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        if (failed) throw failed.reason;
      }
      writeFileSync(join(temp, MARKETPLACE_MARKER), JSON.stringify({ slug: skill.slug, repo, commit, addedAt: new Date().toISOString() }));
    } catch (e) {
      rmSync(temp, { recursive: true, force: true });
      throw new RpcError('unavailable', `Couldn’t download ${skill.name}: ${(e as Error).message}`);
    }
    const dir = join(root, folder);
    rmSync(dir, { recursive: true, force: true });
    renameSync(temp, dir);
    const added = this.read(bot, folder, true);
    if (!added) throw new RpcError('invalid_params', `${skill.name} has no SKILL.md`);
    this.ctx.bus.emit('skill.updated', added);
    return added;
  }

  delete(botId: string, name: string): { ok: true } {
    const bot = this.ctx.s.bots.require(botId);
    const slug = skillSlug(name);
    const dir = join(this.dir(bot), slug);
    if (!existsSync(dir)) throw notFound('Skill', name);
    rmSync(dir, { recursive: true, force: true });
    this.ctx.bus.emit('skill.deleted', { botId, name: slug });
    return { ok: true };
  }
}
