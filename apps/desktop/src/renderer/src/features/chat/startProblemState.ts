/**
 * Why a chat with nothing in it yet can't get going, as the card its empty screen shows (StartProblem.tsx): its agent
 * switched off, not installed or signed out (what the app knows of the agent), or a start that failed (the chat's
 * `startError`, main's `ChatService.startFailed`: a CLI that won't spawn, an expired login, an agent that exits). The
 * words and fixes are a failed turn's (chat-core `turnFailure`), with Try again starting the agent once more. Null
 * while nothing is wrong: the bot is about to say its first words. Pure.
 */
import type { Bot, Provider, Thread } from '@appubot/protocol';
import { agentDisplayName, providerLogin, turnFailure, type FailureFix, type TurnFailure } from '@appubot/chat-core';
import { t } from '../../lib/i18n';

export function startProblem(thread: Thread | undefined, bot: Bot, providers: readonly Provider[]): TurnFailure | null {
  const providerId = thread?.providerId ?? bot.providerId;
  const p = providers.find((x) => x.id === providerId);
  // the agents not read yet (the window's first moment): nothing to say
  if (!p) return null;
  const agent = agentDisplayName(p, providers);
  const who = { botName: bot.name, agentName: agent, fresh: true };
  if (!p.enabled) {
    return { kind: 'other', title: t('chat.start.off', { agent }), body: t('shared.turn.model.body', { bot: bot.name }), fixes: ['agents', 'model'], agentsLabel: t('shared.turn.openAgents'), detail: '' };
  }
  const login = providerLogin(p).kind;
  if (login === 'not_installed') return { ...turnFailure('not installed', who), detail: '' };
  if (login === 'logged_out') return { ...turnFailure('signed out', who), detail: p.lastError?.trim() ? turnFailure(p.lastError, who).detail : '' };
  const error = thread?.startError?.providerId === providerId ? thread.startError.message : login === 'error' ? p.lastError?.trim() || '' : '';
  if (!error && login !== 'error') return null;
  const f = turnFailure(error, who);
  // what the words say needs fixing first (a sign-in, an install, another model), then Try again
  if (f.kind === 'sign-in' || f.kind === 'not-installed' || f.kind === 'model' || f.kind === 'limit') return { ...f, fixes: [...f.fixes.filter((x) => x !== 'retry'), 'retry'] };
  const fixes: FailureFix[] = ['retry', 'model', ...(f.kind === 'stopped' ? ['agents' as const] : [])];
  return { ...f, title: t('chat.start.failed', { agent }), body: '', fixes };
}
