/**
 * Why a workflow step's model turn failed, read from the error its agent gave, so the step can say it in one line
 * with what to do next (wait and run it again, check the connection or the plan, choose another model, change the
 * input). `reason`: the provider's own words, tidied and kept short, for the kinds that quote them. Pure.
 */

export type StepFailureKind =
  | 'signIn' | 'billing' | 'modelGone' | 'tooLong' | 'toolUse' | 'blocked' | 'notPermitted' | 'modelBusy'
  | 'busy' | 'timedOut' | 'offline' | 'refused' | 'failed';

export interface StepFailure { kind: StepFailureKind; reason?: string }

/** the provider's words kept, at most */
export const STEP_REASON_MAX = 300;

const RULES: [StepFailureKind, RegExp][] = [
  ['signIn', /unauthori[sz]ed|\b401\b|invalid (api |x-api-)?key|api key (is )?(missing|invalid|expired)|authenticat|not (signed|logged) in|sign(ed)? ?in again|log ?in again|token (has )?expired|credentials/],
  ['billing', /billing|credit balance|out of credits?|insufficient (credit|balance|funds|quota)|exceeded your (current )?quota|payment required|\b402\b|usage limit|plan (does not|doesn['’]t) include|upgrade your plan/],
  ['modelGone', /model[^.\n]{0,60}(not found|does(n['’]t| not) exist|unavailable|not available|no longer|deprecated|unknown|unsupported)|model_not_found|no such model|unknown model|unsupported model|invalid model/],
  ['tooLong', /context (length|window|limit)|context_length|maximum context|prompt is too long|input is too long|too many (input )?tokens|token limit|request too large|\b413\b/],
  ['toolUse', /tool[ _]use|tool[_ ]calls? (is |are )?not (supported|allowed)|tools? (is |are )?not supported|does(n['’]t| not) support tools|function calling (is )?not supported/],
  ['blocked', /content (policy|filter|management)|safety (system|filter|policy)|flagged|moderation|blocked (by|due)|output blocked|prompt blocked/],
  ['notPermitted', /not permitted|not allowed to use|permission_error|permission denied for (this )?model|\b403\b|forbidden|access (to this model )?(is )?denied|does not have access/],
  ['modelBusy', /another (request|turn|message) is (running|in progress)|already (running|in progress|answering)|is busy with/],
  ['busy', /rate.?limit|too many requests|\b429\b|overloaded|\b529\b|\b503\b|service unavailable|over capacity|at capacity|temporarily unavailable/],
  ['timedOut', /timed? ?out|timeout|deadline exceeded/],
  ['offline', /network|econn(reset|refused|aborted)|enotfound|eai_again|fetch failed|socket hang up|offline|getaddrinfo|dns|could not resolve|connection (reset|refused|error|closed)|unable to connect/],
  ['refused', /invalid_request|bad request|\b400\b|refused|did not accept|was rejected|not accepted/],
];

/** the provider's own words: one line, no "SomethingError:" before them, kept short */
export function providerReason(error: string | undefined): string | undefined {
  const text = (error ?? '').replace(/\s+/g, ' ').trim().replace(/^(?:[A-Za-z]*Error:\s*)+/, '');
  if (!text) return undefined;
  const chars = Array.from(text);
  return chars.length > STEP_REASON_MAX ? `${chars.slice(0, STEP_REASON_MAX - 1).join('').trimEnd()}…` : text;
}

/** What went wrong with a step's model turn, from its agent's error. */
export function stepFailure(error: string | undefined): StepFailure {
  const text = (error ?? '').toLowerCase();
  const kind = text.trim() ? (RULES.find(([, re]) => re.test(text))?.[0] ?? 'failed') : 'failed';
  const reason = kind === 'notPermitted' || kind === 'refused' || kind === 'failed' ? providerReason(error) : undefined;
  return reason ? { kind, reason } : { kind };
}
