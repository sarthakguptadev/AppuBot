import { z } from 'zod';
import { Id, Timestamp } from './entities';

/*
 * Usage Credits: one balance per account, for what AppuBot runs for it (the computers its bots start, Claude on
 * AppuBot AI, more later), shown in credits and nothing else. There are three buckets, spent in this order: the
 * month's (a plan's, renewed with it, what is unused then goes), restricted ones (good for named kinds only: the free
 * plan's one credit pays for a computer), bought ones (they never end).
 *
 * The apps ask over the wire (`credits.get`, `credits.history`) or the backend's own routes (`CREDITS_PATHS`), with
 * the same answers, and hear `credits.updated` when the balance moved. Amounts are credits to two decimals: show them
 * rounded down, and "under 1" for what is left between 0 and 1.
 *
 * Running low and running out come as a `brain.notice` with `code: 'limit'`, `limit: 'credits'` and `creditsLeft`
 * (0: nothing left).
 *
 * Off until launch: the methods answer `unknown_method`, the routes 404, and no event or notice is sent.
 */

/** what uses credits today; an app shows a kind it doesn't know as other use */
export const CREDIT_KINDS = ['computer', 'claude', 'tool'] as const;
/** an amount of credits, to two decimals */
export const CreditAmount = z.number();

export const CreditsSchema = z.object({
  /** all that is left, every bucket together */
  left: CreditAmount,
  /** `low`: a fifth of the month's credits or less (without a plan: of what was given); `empty`: nothing left */
  level: z.enum(['ok', 'low', 'empty']),
  /** the plan's credits this month; null without a plan that has some */
  month: z.object({
    left: CreditAmount,
    total: CreditAmount,
    /** what is left goes then */
    endsAt: Timestamp,
    /** how many come then; null when the plan ends then */
    next: CreditAmount.nullable(),
  }).nullable(),
  bought: CreditAmount,
  restricted: z.array(z.object({ left: CreditAmount, total: CreditAmount, kinds: z.array(z.string()), endsAt: Timestamp.optional() })),
});
export type Credits = z.infer<typeof CreditsSchema>;

/**
 * One line of the history. `use`: what one computer, or one reply of a bot, has used so far. The rest move the balance
 * without use: `month` (a month's credits came, or more of them with a bigger plan), `free` (the free plan's credit),
 * `bought`, `added` and `removed` (AppuBot's support), `ended` (a month's unused ones went).
 */
export const CreditEntrySchema = z.object({
  id: z.string(),
  type: z.enum(['use', 'month', 'free', 'bought', 'added', 'removed', 'ended']),
  /** below 0 where credits went */
  credits: CreditAmount,
  /** when it began */
  at: Timestamp,
  /** `use`: when it last used some */
  until: Timestamp.optional(),
  /** `use`: one of `CREDIT_KINDS`, or a newer one */
  kind: z.string().optional(),
  botId: Id.optional(),
  /** the bot's name then (the bot may be gone) */
  botName: z.string().optional(),
  chatId: Id.optional(),
  /** `computer`: which one and its size (cores, GB of memory) */
  computer: z.object({ id: z.string().optional(), cpu: z.number().int(), memory: z.number().int() }).optional(),
  /** a model's use: its id */
  model: z.string().optional(),
});
export type CreditEntry = z.infer<typeof CreditEntrySchema>;

export const CREDITS_PAGE_MAX = 100;
/** newest first; `next` asks for the page after (`cursor`), absent on the last */
export const CreditsHistorySchema = z.object({ entries: z.array(CreditEntrySchema), next: z.string().optional() });
export type CreditsHistory = z.infer<typeof CreditsHistorySchema>;

/** the backend's routes, with the account's session */
export const CREDITS_PATHS = {
  /** `GET` → `Credits` */
  get: '/v1/credits',
  /** `GET ?cursor=&limit=` → `CreditsHistory` */
  history: '/v1/credits/history',
} as const;

export const CreditsMethods = {
  /** the account's Usage Credits; a computer of the person's own has none and answers `unknown_method` */
  'credits.get': { params: z.object({}).default({}), result: CreditsSchema },
  /** the account's own person only: it names every bot on the account */
  'credits.history': { params: z.object({ cursor: z.string().max(200).optional(), limit: z.number().int().min(1).max(CREDITS_PAGE_MAX).default(50) }).default({ limit: 50 }), result: CreditsHistorySchema },
} as const;

export const CreditsEvents = {
  'credits.updated': CreditsSchema,
} as const;
