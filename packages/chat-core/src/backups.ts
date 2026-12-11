/**
 * Backup models (`Bot.backups`): the ones offered to a bot that has none yet, from the agents this computer can run
 * now. Pure.
 */
import { BACKUP_MODELS_MAX, isFreeAgent, providerBase, type BackupModel, type Bot, type Provider, type ProviderLimits, type Settings } from '@appubot/protocol';
import { limitsForModel } from './limits';

/** the backups a bot's turns go to: its own list when it has one, else the default list in Settings */
export function backupsOf(bot: Pick<Bot, 'backups'>, settings: Pick<Settings, 'defaultBackups'> | null | undefined): BackupModel[] {
  return bot.backups?.length ? bot.backups : settings?.defaultBackups ?? [];
}

/** agents with a plan of their own, most capable first: the order other agents are offered in */
const PLAN_AGENTS = ['claude-code', 'codex', 'grok', 'cursor', 'antigravity-acp', 'gemini', 'copilot', 'kimi'];
/** how many are offered at once */
export const BACKUP_SUGGESTIONS = 3;

/** whether an agent can run a chat now: installed, on, and signed in (or one that needs no sign-in) */
export function canBackUp(p: Pick<Provider, 'id' | 'installed' | 'enabled' | 'authStatus' | 'auth'>): boolean {
  if (!p.installed || p.enabled === false) return false;
  if (p.auth) return p.auth.state !== 'logged_out';
  return p.authStatus !== 'needs_auth' && p.authStatus !== 'not_installed' && p.authStatus !== 'error';
}

/** whether a message waits for the person's pick at a usage limit (`Bot.backupAsk`): by default, only when there are no backups */
export function asksFirst(bot: Pick<Bot, 'backupAsk'>, backups: readonly BackupModel[]): boolean {
  return bot.backupAsk ?? backups.length === 0;
}

const rank = (p: Pick<Provider, 'id'>): number => {
  const i = PLAN_AGENTS.indexOf(providerBase(p.id));
  return i < 0 ? PLAN_AGENTS.length : i;
};

/**
 * Backups for a bot on `own`, best first: the same model on another account of its agent (a usage limit is the
 * account's, so the same model goes on answering), then the other agents signed in here on their own default models,
 * those with a plan first, and the free agent last. Never `own` or one already in `have`.
 */
export function suggestBackups(own: Pick<BackupModel, 'providerId' | 'modelId'>, providers: readonly Provider[], have: readonly BackupModel[] = [], max = BACKUP_SUGGESTIONS): BackupModel[] {
  const taken = (id: string) => id === own.providerId || have.some((h) => h.providerId === id);
  const usable = providers.filter((p) => canBackUp(p) && !taken(p.id));
  const base = providerBase(own.providerId);
  const sameAgent = usable.filter((p) => providerBase(p.id) === base).map((p): BackupModel => ({ providerId: p.id, ...(own.modelId ? { modelId: own.modelId } : {}) }));
  const others = usable
    .filter((p) => providerBase(p.id) !== base && !isFreeAgent(p.id))
    .sort((a, b) => rank(a) - rank(b))
    .map((p): BackupModel => ({ providerId: p.id }));
  const free = usable.filter((p) => isFreeAgent(p.id) && providerBase(p.id) !== base).map((p): BackupModel => ({ providerId: p.id }));
  return [...sameAgent, ...others, ...free].slice(0, Math.max(0, Math.min(max, BACKUP_MODELS_MAX - have.length)));
}

/** why a backup is passed over now: its usage limit is used up, or its agent can't run a chat (off, signed out, missing) */
export type BackupSkip = 'limit' | 'off';

export function backupSkip(b: Pick<BackupModel, 'providerId' | 'modelId'>, providers: readonly Provider[], limits: readonly ProviderLimits[] | undefined, now = Date.now()): BackupSkip | undefined {
  const p = providers.find((x) => x.id === b.providerId);
  if (!p || !canBackUp(p)) return 'off';
  const left = limitsForModel(limits?.find((l) => l.providerId === b.providerId), { id: b.modelId ?? '' }, now);
  return left?.tone === 'out' ? 'limit' : undefined;
}

/**
 * Where a held message is offered to go first (`Thread.held`): the bot's first backup that can answer now, else the
 * first suggestion from the agents signed in here; never the model it is held on. Undefined: nothing can answer.
 */
export function holdPick(held: Pick<BackupModel, 'providerId' | 'modelId'>, backups: readonly BackupModel[], providers: readonly Provider[], limits: readonly ProviderLimits[] | undefined, now = Date.now()): BackupModel | undefined {
  const ok = (b: BackupModel) => !(b.providerId === held.providerId && (b.modelId ?? '') === (held.modelId ?? '')) && !backupSkip(b, providers, limits, now);
  return backups.find(ok) ?? suggestBackups(held, providers, [], BACKUP_MODELS_MAX).find(ok);
}
