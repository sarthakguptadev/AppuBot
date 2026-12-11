import { z } from 'zod';
import { Timestamp } from './entities';

/**
 * Settings › Usage (`usage.summary`): how much the agents on this computer were used, read from their own history
 * (Claude Code's and Codex's session logs, profiles included; Grok's, Pi's and Gemini CLI's session files; OpenCode's
 * and GitHub Copilot's databases), with an estimated cost at public API prices, or the cost an agent logged itself.
 * Nothing is sent anywhere; the estimate is not the user's subscription bill.
 */

/**
 * Today (by the hour), the last 7 or 30 days (by the day), the last 90 days (by the week, from Monday) or the last 365
 * days (by the month), today included. A computer from before 90d and 1y turns them down.
 */
export const UsageRange = z.enum(['today', '7d', '30d', '90d', '1y']);
export type UsageRange = z.infer<typeof UsageRange>;

/** Everything the agents did on this computer, or only what AppuBot's bots did (requests run in a bot's folder). */
export const UsageScope = z.enum(['all', 'bots']);

/**
 * The Bot breakdown's row (and the `usage.summary` `bot` filter) for the turns workflow steps ran, kept apart from the
 * bots' own; no bot folder can be named this.
 */
export const USAGE_WORKFLOWS_DIR = ':workflows';
export type UsageScope = z.infer<typeof UsageScope>;

/** Token counts and what they'd cost at API prices. `input` is the uncached part only. */
export const UsageTotalsSchema = z.object({
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  cacheRead: z.number().int().nonnegative(),
  cacheWrite: z.number().int().nonnegative(),
  /** all four together */
  tokens: z.number().int().nonnegative(),
  /** estimated, USD */
  costUsd: z.number().nonnegative(),
  /** what reading from the cache saved against paying full input price for those tokens, USD */
  cacheSavingsUsd: z.number().nonnegative(),
  /** tokens of models with no known price and no cost logged by their agent (counted, never priced) */
  unpricedTokens: z.number().int().nonnegative(),
  /** model requests counted */
  requests: z.number().int().nonnegative(),
});
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

/** One bar of the chart: an hour (today), a day, a week or a month, starting at `start` (local time; the first may start mid-week or mid-month, where the range does). */
export const UsageBucketSchema = z.object({
  start: Timestamp,
  tokens: z.number().int().nonnegative(),
  costUsd: z.number().nonnegative(),
  /** the part of `tokens` read from the cache. Absent from a computer from before it. */
  cacheRead: z.number().int().nonnegative().optional(),
});
export type UsageBucket = z.infer<typeof UsageBucketSchema>;

export const UsageModelRowSchema = UsageTotalsSchema.extend({
  /** the id as the agent logged it, date suffix dropped (`claude-opus-4-5`, `gpt-5.5`) */
  model: z.string(),
  /** for people ("Claude Opus 4.5", "GPT-5.5") */
  name: z.string(),
  /** whether the price table knows it, or its agent logged a cost for it */
  priced: z.boolean(),
});
export type UsageModelRow = z.infer<typeof UsageModelRowSchema>;

export const UsageAgentRowSchema = UsageTotalsSchema.extend({
  /** the provider id (`claude-code`, `codex`, a profile's `claude-code@work`, `grok`, `opencode`, `copilot`, `gemini`, `pi`) */
  id: z.string(),
  /** "Claude Code", or "Claude Code · Work" when it has profiles */
  name: z.string(),
});
export type UsageAgentRow = z.infer<typeof UsageAgentRowSchema>;

export const UsageSummarySchema = z.object({
  range: UsageRange,
  scope: UsageScope,
  from: Timestamp,
  to: Timestamp,
  totals: UsageTotalsSchema,
  /** the part of it that ran in a bot's folder (the rest is the agents used outside AppuBot) */
  byBots: z.object({ tokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative() }),
  bucket: z.enum(['hour', 'day', 'week', 'month']),
  series: z.array(UsageBucketSchema),
  /** most expensive first */
  models: z.array(UsageModelRowSchema),
  agents: z.array(UsageAgentRowSchema),
  /**
   * Each bot's part, by its folder's name under the bots' folder (`Bot.workspace`'s last part), most tokens first, with
   * its tokens per bucket of `series`; workflow steps' turns are a row of its own (`USAGE_WORKFLOWS_DIR`). Absent
   * from a computer from before it.
   */
  bots: z.array(z.object({ dir: z.string(), tokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative(), series: z.array(z.number().int().nonnegative()), cacheRead: z.number().int().nonnegative().optional(), output: z.number().int().nonnegative().optional() })).optional(),
  /** each agent of `agents`, its tokens and cost per bucket of `series` (the chart's stacks). Absent from a computer from before it. */
  agentSeries: z.array(z.object({ id: z.string(), tokens: z.array(z.number().int().nonnegative()), costUsd: z.array(z.number().nonnegative()), cacheRead: z.array(z.number().int().nonnegative()).optional() })).optional(),
  /**
   * The chats that used the most (their agent session's requests, most cost first, at most 20), where the computer knows
   * which chat a session ran for. Absent from a computer from before it.
   */
  chats: z.array(z.object({ threadId: z.string(), tokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative(), last: Timestamp, cacheRead: z.number().int().nonnegative().optional(), output: z.number().int().nonnegative().optional() })).optional(),
  /** the agents whose history was found on this computer (none: the page says so) */
  sources: z.array(z.object({ id: z.string(), name: z.string() })),
  /** the day the price table was last checked (YYYY-MM-DD) */
  pricesAsOf: z.string(),
  /** each day of the range that had any use (local YYYY-MM-DD), oldest first. Absent from a computer from before it. */
  days: z.array(z.object({ date: z.string(), tokens: z.number().int().nonnegative(), costUsd: z.number().nonnegative(), cacheRead: z.number().int().nonnegative() })).optional(),
  /** the agent sessions the range's requests ran in (a request with no session id counts as its own) */
  sessions: z.number().int().nonnegative().optional(),
  /** the oldest request the computer still has in its agents' history (its counting starts there), when it has any */
  since: Timestamp.optional(),
  /** only this bot's part (its folder's name), when the page asked for one */
  bot: z.string().optional(),
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;
