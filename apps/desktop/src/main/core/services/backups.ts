/**
 * Backup models (`Bot.backups`): which model a chat's turn goes to when the chat's own can't answer, and when it goes
 * back. The chat service moves the thread (`ChatService.runTurn`); this decides where to.
 *
 * A model can't answer while its plan's usage limit is used up (the plan meters, `LimitsService`, say so), while its
 * agent is known to be signed out, not installed or switched off, and for a while after a turn on it failed with a limit, sign-in
 * or outage error (`STRIKE_MS`; a limit until its reset when the meters know it). The next turns then go straight to
 * a backup instead of failing again, and the chat's own model is tried again once none of that holds.
 */
import { agentDisplayName, failureKind, limitResetFromText, limitsForModel, poolOf } from '@appubot/chat-core';
import type { BackupModel, BackupReason, Bot, Thread } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import type { LoginScope } from './logins';

/** how long a model that just failed is passed over, by why */
export const STRIKE_MS: Record<BackupReason, number> = { limit: 15 * 60_000, 'sign-in': 10 * 60_000, down: 10 * 60_000 };

/** Whether a failed turn's error is one a backup answers for, and which kind. */
export function backupReason(error: string): BackupReason | undefined {
  switch (failureKind(error)) {
    case 'limit': return 'limit';
    case 'sign-in': return 'sign-in';
    case 'network':
    case 'stopped':
    case 'not-installed':
    case 'model':
      return 'down';
    default:
      return undefined;
  }
}

export const sameModel = (a: Pick<BackupModel, 'providerId' | 'modelId'>, b: Pick<BackupModel, 'providerId' | 'modelId'>): boolean =>
  a.providerId === b.providerId && (a.modelId ?? '') === (b.modelId ?? '');

/** the chat's own model: what it went back to last, or what it is on */
export function ownModel(thread: Pick<Thread, 'providerId' | 'modelId' | 'effortId' | 'fallback'>): BackupModel {
  const own = thread.fallback ?? thread;
  return { providerId: own.providerId, ...(own.modelId ? { modelId: own.modelId } : {}), ...(own.effortId ? { effort: own.effortId } : {}) };
}

export interface Blocked { reason: BackupReason; until?: number }

const keyOf = (scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>): string => `${scope}\u0000${m.providerId}\u0000${m.modelId ?? ''}`;

export class Backups {
  private strikes = new Map<string, Blocked & { until: number }>();

  constructor(private ctx: CoreCtx) {}

  /** why this model can't answer now; undefined when it can */
  blocked(scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>, now = Date.now()): Blocked | undefined {
    const provider = this.ctx.s.providers.list(scope).find((p) => p.id === m.providerId);
    // known to be missing only: an agent not checked yet (just after launch) is given its go
    if (!provider || provider.enabled === false || provider.authStatus === 'not_installed') return { reason: 'down' };
    if (provider.auth?.state === 'logged_out') return { reason: 'sign-in' };
    const out = this.limitOut(scope, m, now);
    if (out) return out;
    const strike = this.strikes.get(keyOf(scope, m));
    if (strike && strike.until > now) return strike;
    return undefined;
  }

  private limitOut(scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>, now: number): Blocked | undefined {
    const limits = this.ctx.s.limits.list(scope, false).find((l) => l.providerId === m.providerId);
    const left = limitsForModel(limits, { id: m.modelId ?? '', name: this.ctx.s.providers.catalog.model(m.providerId, m.modelId)?.name }, now);
    if (left?.tone !== 'out') return undefined;
    return { reason: 'limit', ...(left.backAt ? { until: left.backAt } : {}) };
  }

  /** when this model's usage limit resets, where its plan's meters know it */
  limitReset(scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>, now = Date.now()): number | undefined {
    return this.limitOut(scope, m, now)?.until;
  }

  /**
   * A turn on this model just failed this way: pass it over for a while. A usage limit the meters don't show is also
   * shown as the model's own used-up window (`LimitsService.holdModel`) until the reset the error names; it's still
   * tried again after `STRIKE_MS`, and an answer clears it.
   */
  strike(scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>, reason: BackupReason, error = '', now = Date.now()): void {
    const known = reason === 'limit' ? this.limitOut(scope, m, now) : undefined;
    const until = known?.until && known.until > now ? known.until : now + STRIKE_MS[reason];
    this.strikes.set(keyOf(scope, m), { reason, until });
    if (reason !== 'limit' || known) return;
    const resetsAt = limitResetFromText(error, now);
    const named = resetsAt && resetsAt > now ? resetsAt : undefined;
    const name = m.modelId ? this.ctx.s.providers.catalog.model(m.providerId, m.modelId)?.name : undefined;
    this.ctx.s.limits.holdModel(scope, m.providerId, { id: m.modelId ?? '', ...(name ? { name } : {}) }, named ?? until, named);
  }

  /** it answered: nothing holds it back any more */
  clear(scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>): void {
    this.strikes.delete(keyOf(scope, m));
    this.ctx.s.limits.releaseModel(scope, m.providerId, m.modelId ?? '');
  }

  /**
   * The same model on the other plan accounts of its agent a turn carries on with at a usage limit (Settings › Agents
   * › Switch accounts), in the person's order; none when switched off.
   */
  pool(scope: LoginScope, own: BackupModel): BackupModel[] {
    return poolOf(own, this.ctx.s.providers.list(scope), this.ctx.s.settings.get());
  }

  /** the chat's own model, the same model on its agent's other accounts (`pool`), then the bot's backups, each once */
  candidates(bot: Pick<Bot, 'backups'>, own: BackupModel, scope: LoginScope): BackupModel[] {
    const out: BackupModel[] = [own];
    for (const b of [...this.pool(scope, own), ...bot.backups ?? []]) if (!out.some((c) => sameModel(c, b))) out.push(b);
    return out;
  }

  /** The first of them that can answer, passing over those this turn already tried; undefined when none can. */
  pick(bot: Pick<Bot, 'backups'>, own: BackupModel, scope: LoginScope, tried: readonly Pick<BackupModel, 'providerId' | 'modelId'>[] = [], now = Date.now()): BackupModel | undefined {
    return this.candidates(bot, own, scope).find((c) => !tried.some((t) => sameModel(t, c)) && !this.blocked(scope, c, now));
  }

  /** the model's name (`Opus 5.5`), or the agent's (`Codex · Work`) on its own default model */
  label(scope: LoginScope, m: Pick<BackupModel, 'providerId' | 'modelId'>): string {
    if (m.modelId) return this.ctx.s.providers.catalog.model(m.providerId, m.modelId)?.name ?? m.modelId;
    const all = this.ctx.s.providers.list(scope);
    const provider = all.find((p) => p.id === m.providerId);
    return provider ? agentDisplayName(provider, all) : m.providerId;
  }
}
