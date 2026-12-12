/**
 * Adding a bot from a bot file (protocol `botFile.ts`): a file someone exported, a link to the directory, or a pick
 * in Browse bots. Pure, with the computer's ordinary calls passed in, so the desktop and the phone add a bot the same
 * way: on the person's own agent and model (the file's suggestion only where they have it), at the Ask approval level
 * whatever the file says, with its routines paused, its skills and its look. Nothing in the file is run or connected.
 */
import {
  BOT_FILE_APP, BOT_SLUG, BotFileError, LEVEL_MODE_ID, botFileFrom, marketplaceLink,
  type AgentCatalog, type AppToolkit, type Bot, type BotFile, type BotFileSource, type Character, type DirectoryBot, type DirectoryIndex,
  type MethodName, type MethodParams, type MethodResult, type Provider, type Routine,
} from '@appubot/protocol';
import { t } from './i18n';
import { importName } from './botImport';

export type BotFileRpc = <M extends MethodName>(method: M, params?: MethodParams<M>) => Promise<MethodResult<M>>;

/** The agent and model a bot from a file starts on ('' model: the agent's own default). */
export interface BotFileAgent { providerId: string; modelId: string; /** a level picked in the preview ('' or absent: Settings') */ effort?: string }

export interface BotFileAgentContext {
  providers: readonly Pick<Provider, 'id' | 'installed' | 'enabled'>[];
  catalogs: Readonly<Record<string, Pick<AgentCatalog, 'models'>>>;
  defaultProviderId: string;
  defaultModelId: string;
}

/**
 * Where a bot from a file runs: the suggested agent when it is installed and on here, with the suggested model only
 * when that agent lists it; otherwise the person's own default agent and model (or the first agent that can run).
 */
export function botFileAgent(file: Pick<BotFile, 'suggested'>, ctx: BotFileAgentContext): BotFileAgent {
  const usable = ctx.providers.filter((p) => p.installed && p.enabled).map((p) => p.id);
  const own = (providerId: string): string => (providerId === ctx.defaultProviderId ? ctx.defaultModelId : '');
  const agent = file.suggested.agent;
  if (agent && usable.includes(agent)) {
    const model = file.suggested.model;
    const listed = !!model && (ctx.catalogs[agent]?.models ?? []).some((m) => m.id === model);
    return { providerId: agent, modelId: listed ? model! : own(agent) };
  }
  const providerId = !usable.length || usable.includes(ctx.defaultProviderId) ? ctx.defaultProviderId : usable[0]!;
  return { providerId, modelId: own(providerId) };
}

/** Whether the file's suggested agent and model are what the bot will start on. */
export function botFileUsesSuggested(file: Pick<BotFile, 'suggested'>, pick: BotFileAgent): boolean {
  return !!file.suggested.agent && file.suggested.agent === pick.providerId && (!file.suggested.model || file.suggested.model === pick.modelId);
}

export interface AddBotFileOptions {
  agent: BotFileAgent;
  /** the bots' names here, so the new one gets a name of its own */
  taken: readonly string[];
  /** the computer keeps custom characters (`charactersSupported`) */
  characters?: boolean;
  /** the shapes the computer takes (an older one refuses the newer shapes) */
  shapes?: readonly string[];
  /** the Marketplace bot's slug, when it comes from there: kept on the bot */
  marketplace?: string;
}

export interface AddedBotFile {
  bot: Bot;
  /** what couldn't be added (a routine or skill the computer refused), by name */
  skipped: string[];
}

/** Makes the bot from a file with the computer's ordinary calls: its look, the bot, then its skills and routines (paused). */
export async function addBotFile(rpc: BotFileRpc, file: BotFile, opts: AddBotFileOptions): Promise<AddedBotFile> {
  const skipped: string[] = [];
  let characterId: string | undefined;
  const character = file.look.character;
  if (character && opts.characters) {
    characterId = await rpc('characters.save', { name: character.name, body: character.body, face: character.face, source: 'imported' })
      .then((c) => c.id, () => undefined);
  }
  const shape = !opts.shapes || opts.shapes.includes(file.look.shape) ? file.look.shape : 'circle';
  const bot = await rpc('bots.create', {
    name: importName(file.name, [...opts.taken]),
    job: file.description,
    instructions: file.instructions,
    color: file.look.color,
    shape,
    ...(characterId ? { characterId } : {}),
    providerId: opts.agent.providerId,
    modelId: opts.agent.modelId,
    ...(opts.agent.effort ? { effort: opts.agent.effort } : {}),
    modeId: LEVEL_MODE_ID.ask,
    computerUse: file.computerUse,
    ...(opts.marketplace ? { marketplace: opts.marketplace } : {}),
  });
  for (const s of file.skills) {
    await rpc('skills.save', { botId: bot.id, name: s.name, description: s.description, body: s.body }).catch(() => skipped.push(s.name));
  }
  for (const r of file.routines) {
    await rpc('routines.create', { botId: bot.id, name: r.name, prompt: r.prompt, schedule: r.schedule, deliverTo: r.deliverTo, enabled: false }).catch(() => skipped.push(r.name));
  }
  return { bot, skipped };
}

/** Why a file couldn't be added, in words for the person. */
export function botFileProblem(e: unknown): string {
  if (e instanceof BotFileError) {
    if (e.reason === 'newer') return t('shared.botFile.newer');
    if (e.reason === 'too-large') return t('shared.botFile.tooLarge');
    return t('shared.botFile.notABot');
  }
  return t('shared.botFile.notABot');
}

/**
 * The directory slug in something pasted: `appubot://marketplace/add?bot=…` (or `appubot://directory/add?slug=…`), `https://appu.bot/directory/<slug>` (its
 * `.appubot` file too) or a bare slug; null for anything else, another host included.
 */
export function botFileLinkSlug(text: string): string | null {
  const s = text.trim();
  if (BOT_SLUG.test(s)) return s;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol === 'appubot:') { const item = marketplaceLink(s); return item?.kind === 'bot' ? item.slug : null; }
  if (u.protocol !== 'https:' || (u.hostname !== 'appu.bot' && u.hostname !== 'www.appu.bot') || u.port) return null;
  const m = /^\/directory\/([^/]+?)(?:\.appubot)?\/?$/.exec(u.pathname);
  return m && BOT_SLUG.test(m[1]!) ? m[1]! : null;
}

/** The directory's bots for a search and a category ('' all), in the list's own order (newest first). */
export function filterDirectory(index: Pick<DirectoryIndex, 'bots'>, query: string, category: string): DirectoryBot[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return index.bots.filter((b) => {
    if (category && b.category !== category) return false;
    if (!words.length) return true;
    const hay = [b.name, b.description, b.author.name, b.category, ...b.tags, ...b.apps].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * The apps a bot works with, for its file: the ones on for it here (connected, not turned off for it) that its
 * instructions, skills or routines name, by the app's name or id. A bot that never names an app needs none.
 */
export function botFileApps(src: Pick<BotFileSource, 'bot' | 'skills' | 'routines'>, connected: readonly Pick<AppToolkit, 'slug' | 'name'>[]): string[] {
  const off = new Set(src.bot.appsOff);
  const text = [
    src.bot.job, src.bot.instructions,
    ...(src.skills ?? []).flatMap((s) => [s.name, s.description ?? '', s.body ?? '']),
    ...(src.routines ?? []).filter((r) => r.botId === src.bot.id).flatMap((r) => [r.name, r.prompt]),
  ].join('\n').toLowerCase();
  const names = (a: Pick<AppToolkit, 'slug' | 'name'>) => [a.slug, a.name].map((n) => n.trim().toLowerCase()).filter((n) => n.length >= 3);
  const named = (n: string) => new RegExp('(^|[^a-z0-9])' + n.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&') + '($|[^a-z0-9])').test(text);
  return [...new Set(connected.filter((a) => !off.has(a.slug) && BOT_FILE_APP.test(a.slug) && names(a).some(named)).map((a) => a.slug))];
}

/** Everything export needs, read with the computer's ordinary calls, made into a file by protocol `botFileFrom`. */
export async function exportBotFile(rpc: BotFileRpc, bot: Bot, opts: { characters?: readonly Character[]; words?: readonly string[] } = {}): Promise<BotFile> {
  const [listed, routines, connections] = await Promise.all([
    rpc('skills.list', { botId: bot.id }).catch(() => []),
    rpc('routines.list').catch((): Routine[] => []),
    rpc('apps.connections').catch(() => []),
  ]);
  const own = listed.filter((s) => s.botId === bot.id && s.source !== 'bundled');
  const skills = await Promise.all(own.map((s) => (s.body !== undefined ? Promise.resolve(s) : rpc('skills.get', { botId: bot.id, name: s.name }).catch(() => s))));
  const slugs = [...new Set(connections.filter((c) => c.status.toUpperCase() === 'ACTIVE').map((c) => c.slug))].slice(0, 50);
  const toolkits = slugs.length
    ? await rpc('apps.catalog', { slugs, limit: 50 }).then((r) => r.toolkits, () => slugs.map((slug) => ({ slug, name: slug })))
    : [];
  const src: BotFileSource = { bot, skills, routines, character: opts.characters?.find((c) => c.id === bot.characterId) };
  return botFileFrom({ ...src, apps: botFileApps(src, toolkits) }, { words: opts.words });
}
