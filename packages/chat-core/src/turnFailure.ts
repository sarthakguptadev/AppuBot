/**
 * A turn that failed, as something a person can act on (2026-11-17, the owner's "for model errors and other stuff make
 * cards instead of a red error, with the ability to fix, like a model pick"): the agent's own error text read into
 * what went wrong in plain words and what puts it right (another model, a sign-in, a new thread, trying again). The
 * app draws it as a card with those fixes in it; the raw words stay available under it. Pure.
 */
import { PLAN_REQUIRED } from '@appubot/protocol';
import { t } from './i18n';

export type FailureKind = 'not-installed' | 'model' | 'limit' | 'context' | 'sign-in' | 'network' | 'stopped' | 'plan' | 'other';
/**
 * What the card offers: `model` the chat's own model picker, `retry` the same message once more, `agents` Settings ›
 * Agents (install, sign in), `new-thread` a fresh thread, `plans` the cloud plans.
 */
export type FailureFix = 'model' | 'retry' | 'agents' | 'new-thread' | 'plans';

export interface TurnFailure {
  kind: FailureKind;
  title: string;
  /** one line on what to do */
  body: string;
  /** best first */
  fixes: FailureFix[];
  /** what `agents` is called on its button for this failure */
  agentsLabel: string;
  /** the agent's own words, tidied to one short paragraph ('' when it said nothing) */
  detail: string;
}

const RULES: [FailureKind, RegExp][] = [
  ['not-installed', /not installed|isn['’]t installed|command not found|\benoent\b|executable (was )?not found|no such file or directory/],
  // before the rest: "model … unavailable" also reads as a network or permission failure
  ['model', /model[^.\n]{0,60}(not supported|unsupported|unavailable|not available|not found|does(n['’]t| not) exist|invalid|unknown|deprecated|no longer|not allowed|can['’]t be used)|unsupported model|requested model|no such model|model_not_found|invalid model/],
  ['limit', /usage limit|rate.?limit|quota|too many requests|\b429\b|limit (was )?reached|hit (your|the|its) limit|out of credits?|insufficient (credit|balance|funds|quota)|payment required|\b402\b|billing|launch bonus (has ended|is used up)|used up/],
  ['context', /context (length|window|limit)|context_length|maximum context|prompt is too long|too many tokens|token limit|input is too long|conversation is too long/],
  ['sign-in', /sign(ed)? ?(in|out)|log(ged)? ?(in|out)|login|unauthori[sz]ed|authenticat|invalid (api )?key|api key|\b401\b|\b403\b|forbidden|credentials|token (has )?(expired|is invalid)|permission_error/],
  // the agent's own process going away, before a connection that dropped on the way to the model
  ['stopped', /acp connection closed|agent (crashed|exited|stopped)|process exited|exited with (code|signal)|killed|sigterm|sigkill/],
  ['network', /network|econn|enotfound|etimedout|eai_again|timed? ?out|fetch failed|socket|connection (closed|reset|refused|error)|\b50[0234]\b|service unavailable|bad gateway|internal server error|overloaded|offline|dns|upstream/],
];

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** What kind of failure the agent's words describe. */
export function failureKind(error: string | undefined): FailureKind {
  const text = (error ?? '').toLowerCase();
  if (!text.trim()) return 'other';
  return RULES.find(([, re]) => re.test(text))?.[0] ?? 'other';
}

/**
 * The failure as the card says it. `agentName`: what runs the bot ("Claude Code", "OpenCode"), named where it is the
 * thing to fix; `asked`: the turn answered a message of the user's, so it can be sent again.
 */
/** `stopReason`: the message's own; `PLAN_REQUIRED` is a turn the account's plan has no AI for, whatever its words, which are said where they tell that something is used up; `planOn`: a plan was bought since, so the message can go again. `fresh`: the chat carries on, its next turn on a fresh agent session (a bot's main thread, and every chat once there is one), rather than in a new chat. */
export function turnFailure(error: string | undefined, who: { botName: string; agentName?: string; asked?: boolean; fresh?: boolean; stopReason?: string; planOn?: boolean }): TurnFailure {
  if (who.stopReason === PLAN_REQUIRED && who.planOn) return { kind: 'plan', title: t('shared.turn.plan.on'), body: '', fixes: who.asked ? ['retry'] : [], agentsLabel: t('shared.turn.openAgents'), detail: '' };
  // the backend says it in English only, so it is said in the app's own words
  if (who.stopReason === PLAN_REQUIRED && /\bfree credit is used up\b/i.test(error ?? '')) return { kind: 'plan', title: t('brain.offer.credits'), body: t('shared.turn.plan.title', { bot: who.botName }), fixes: ['plans', 'model'], agentsLabel: t('shared.turn.openAgents'), detail: '' };
  if (who.stopReason === PLAN_REQUIRED) return { kind: 'plan', title: t('shared.turn.plan.title', { bot: who.botName }), body: /\bused up\b/i.test(error ?? '') ? clip(error!.trim(), 400) : '', fixes: ['plans', 'model'], agentsLabel: t('shared.turn.openAgents'), detail: '' };
  // AppuBot AI's own two, told by their first words, in the app's language
  if (/^AppuBot AI is busy right now\b/i.test(error ?? '')) return { kind: 'network', title: t('shared.turn.busy.title'), body: t('shared.turn.busy.body'), fixes: [...(who.asked ? ['retry' as const] : []), 'model'], agentsLabel: t('shared.turn.openAgents'), detail: '' };
  if (/^AppuBot['’]s free AI is used up for today\b/i.test(error ?? '')) return { kind: 'limit', title: t('chat.hold.freeDay'), body: '', fixes: ['plans', ...(who.asked ? ['retry' as const] : [])], agentsLabel: t('shared.turn.openAgents'), detail: '' };
  const kind = failureKind(error);
  const agent = who.agentName?.trim() || t('shared.turn.itsAi');
  const bot = who.botName;
  const detail = clip((error ?? '').replace(/\s+/g, ' ').trim(), 400);
  const retry: FailureFix[] = who.asked ? ['retry'] : [];
  const base = { kind, detail, agentsLabel: t('shared.turn.openAgents') };
  switch (kind) {
    case 'not-installed':
      return { ...base, title: t('shared.turn.notInstalled.title', { agent }), body: t('shared.turn.notInstalled.body', { bot }), fixes: ['agents', 'model'], agentsLabel: t('shared.turn.installIt') };
    case 'model':
      return { ...base, title: t('shared.turn.model.title'), body: t(who.asked ? 'shared.turn.model.bodyRetry' : 'shared.turn.model.body', { bot }), fixes: ['model', ...retry] };
    case 'limit':
      return { ...base, title: t('shared.turn.limit.title', { agent }), body: t('shared.turn.limit.body'), fixes: ['model', ...retry] };
    case 'context':
      if (who.fresh) return { ...base, title: t('shared.turn.context.title'), body: t('shared.turn.context.bodyMain', { bot }), fixes: [...retry, 'model'] };
      return { ...base, title: t('shared.turn.context.title'), body: t('shared.turn.context.body', { bot }), fixes: ['new-thread', 'model'] };
    case 'sign-in':
      return { ...base, title: t('shared.turn.signIn.title', { agent }), body: t('shared.turn.signIn.body', { bot }), fixes: ['agents', 'model', ...retry], agentsLabel: t('shared.turn.signIn') };
    case 'network':
      // what didn't answer may be the model or something the bot called on its way (an app, a site): neither is blamed
      return { ...base, title: t('shared.turn.network.title', { bot }), body: t('shared.turn.network.body'), fixes: [...retry, 'model'] };
    case 'stopped':
      return { ...base, title: t('shared.turn.stopped.title', { agent }), body: t('shared.turn.stopped.body'), fixes: [...retry, 'agents'] };
    default:
      return { ...base, title: t('shared.turn.other.title', { bot }), body: detail ? '' : t('shared.turn.other.body'), fixes: [...retry, 'model'] };
  }
}

/** The agent's words without the generic labels it chains in front ("Error: Internal error: …"). */
const unlabelled = (s: string): string => s.replace(/^(?:\s*(?:(?:internal|unknown|unexpected|api|server) )?(?:error|exception)\s*:\s*)+/i, '');

/**
 * The failure in one line, for a notice or a chat's preview: the card's title where the words name the trouble, else
 * the agent's own words without their labels.
 */
export function failureLine(error: string | undefined, who: { botName: string; agentName?: string }): string {
  const f = turnFailure(error, who);
  return f.kind === 'other' ? clip(unlabelled(f.detail), 200) || f.title : f.title;
}
