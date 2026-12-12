/**
 * Settings › Global: what every bot takes unless it has its own (`Bot.follows`). A bot's fields always hold the values
 * in effect; these say which of them are Settings' (`followsOf`), what Settings' are for one bot (`globalPatch`), and
 * which a change made by hand turns into the bot's own (`ownAfter`).
 */
import { toOfferedMode } from '@appubot/agent-runtime';
import { BOT_FOLLOWS, LEVEL_MODE_ID, approvalLevel, type Bot, type BotFollow, type Settings } from '@appubot/protocol';

type Patch = Partial<Pick<Bot, 'providerId' | 'modelId' | 'effort' | 'fast' | 'modelOptions' | 'modeId'>>;

/** the fields each key covers: setting one of them by hand is a pick of the bot's own */
const FIELDS: Record<BotFollow, readonly (keyof Patch)[]> = {
  model: ['providerId', 'modelId', 'effort', 'fast', 'modelOptions'],
  mode: ['modeId'],
};

const isFollow = (k: string): k is BotFollow => (BOT_FOLLOWS as readonly string[]).includes(k);

/** The bot's model (agent, model, effort, fast mode and options) is Settings' default one. */
function sameModel(b: Pick<Bot, 'providerId' | 'modelId' | 'effort' | 'fast' | 'modelOptions'>, s: Settings): boolean {
  return b.providerId === s.defaultProviderId && (b.modelId ?? '') === s.defaultModelId && b.effort === s.defaultEffort && b.fast === s.defaultFast && !b.modelOptions?.length;
}

/** The bot's permissions are Settings' level, as its agent has it. */
function sameMode(b: Pick<Bot, 'providerId' | 'modeId'>, s: Settings): boolean {
  return (b.modeId ?? '') === (toOfferedMode(b.providerId, s.defaultModeId || undefined) ?? '');
}

/**
 * What a bot without `follows` (one saved before Global, or just made) takes from Settings: each value that is
 * Settings' already. The values stay as they are, so the bot works exactly as before.
 */
export function followsOf(b: Bot, s: Settings): BotFollow[] {
  return [...(sameModel(b, s) ? ['model' as const] : []), ...(sameMode(b, s) ? ['mode' as const] : [])];
}

/** Settings' values of `keys` for one bot: its model, and its permissions on the agent it ends up on. */
export function globalPatch(keys: readonly string[], s: Settings, providerId: string): Patch {
  const model = keys.includes('model');
  const agent = model ? s.defaultProviderId : providerId;
  return {
    ...(model ? { providerId: s.defaultProviderId, modelId: s.defaultModelId, effort: s.defaultEffort, fast: s.defaultFast, modelOptions: [] } : {}),
    ...(keys.includes('mode') ? { modeId: toOfferedMode(agent, s.defaultModeId || undefined) ?? '' } : {}),
  };
}

/**
 * What the bot follows after a change by hand (`bots.update`): a key listed in the patch's `follows` that it didn't
 * follow is followed again; a followed one whose fields the patch sets to something other than Settings' becomes the
 * bot's own. Unknown keys (from a newer version) are kept as they came.
 */
export function ownAfter(prev: readonly string[], patch: Patch & { follows?: string[] }, next: Bot, s: Settings): string[] {
  const asked = patch.follows ?? prev;
  return asked.filter((k) => {
    if (!isFollow(k) || !prev.includes(k)) return true;
    if (!FIELDS[k].some((f) => patch[f] !== undefined)) return true;
    return k === 'model' ? sameModel(next, s) : sameMode(next, s);
  });
}

/**
 * New bots start on Ask: a computer whose default was Full access moves it to Ask, once. Its bots keep the level they
 * have (one that followed Settings' Full access keeps it as its own), and those at Full access that `hearsOthers`
 * (a routine or a channel brings them other people's words) are listed to be asked once whether to switch.
 */
export function moveToAsk(s: Settings, bots: readonly Bot[], hearsOthers: (botId: string) => boolean): { settings: Settings; bots: Bot[] } {
  if (s.askDefault) return { settings: s, bots: [...bots] };
  const wasFull = approvalLevel(s.defaultModeId) === 'full';
  const full = (b: Bot) => approvalLevel(b.modeId) === 'full' || (!b.modeId && wasFull);
  const nudge = bots.filter((b) => full(b) && hearsOthers(b.id)).map((b) => b.id);
  return {
    settings: { ...s, askDefault: true, ...(wasFull ? { defaultModeId: LEVEL_MODE_ID.ask } : {}), ...(nudge.length ? { askNudge: nudge } : {}) },
    bots: wasFull ? bots.map((b) => (b.follows?.includes('mode') ? { ...b, follows: b.follows.filter((k) => k !== 'mode') } : b)) : [...bots],
  };
}

/** The keys `patch.follows` takes back from the bot's own: their values become Settings'. */
export function resetKeys(prev: readonly string[], follows: readonly string[] | undefined): BotFollow[] {
  return (follows ?? []).filter((k): k is BotFollow => isFollow(k) && !prev.includes(k));
}
