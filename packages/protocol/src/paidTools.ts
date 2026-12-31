import { z } from 'zod';

/*
 * The Marketplace's tools: work a bot has another service do (find a work email, read a page, make a video), each call
 * paid with Usage Credits at what the service charges. A cloud names `PAID_TOOLS_FEATURE` where it has them; the person
 * adds the ones they want and their bots can then use those. Names, words and prices are the service's own.
 */

/** the hello feature of a cloud whose Marketplace has tools */
export const PAID_TOOLS_FEATURE = 'paid-tools';

/**
 * What a price is for. `call`: each call, whatever comes of it. `found` and `done`: only when it found or made what was
 * asked. The rest: each second, minute, result, or thousand characters. An app shows one it doesn't know as `result`
 */
export const PAID_TOOL_RULES = ['call', 'found', 'done', 'second', 'minute', 'result', 'characters'] as const;
export type PaidToolRule = (typeof PAID_TOOL_RULES)[number];
export const PaidToolPriceSchema = z.object({
  /** Usage Credits, exact: often a small part of one */
  credits: z.number(),
  rule: z.enum(PAID_TOOL_RULES).catch('result'),
});
export type PaidToolPrice = z.infer<typeof PaidToolPriceSchema>;

export const PaidToolSchema = z.object({
  slug: z.string(),
  name: z.string(),
  /** what it takes and brings back */
  about: z.string(),
  /** a category's id */
  category: z.string(),
  /** the cheapest it can cost */
  price: PaidToolPriceSchema,
  /** more than one service does it, at their own prices */
  from: z.boolean().optional(),
  /** where the cheapest is free: the Usage Credits of the cheapest that isn't, which is tried when the free one fails */
  paidFrom: z.number().optional(),
  /** who does it, each at its price: only where tools were asked for by `slugs` */
  providers: z.array(z.object({ name: z.string(), price: PaidToolPriceSchema })).optional(),
});
export type PaidTool = z.infer<typeof PaidToolSchema>;

const Slug = z.string().min(1).max(80);
export const PaidToolsMethods = {
  /** one page of the tools there are: those of `slugs`, a search or a category */
  'tools.catalog': {
    params: z.object({ search: z.string().max(200).optional(), category: z.string().max(80).optional(), slugs: z.array(Slug).max(50).optional(), cursor: z.string().max(20).optional(), limit: z.number().int().min(1).max(200).default(60) }).default({ limit: 60 }),
    result: z.object({
      categories: z.array(z.object({ id: z.string(), name: z.string() })), tools: z.array(PaidToolSchema), nextCursor: z.string().optional(), total: z.number().int(),
      /** every tool the person's bots have */
      added: z.array(z.string()),
      /** the plan has none: they show, and adding one opens the plans */
      locked: z.boolean().optional(),
    }),
  },
  /** adds tools for the person's bots, or takes them away; `plan_required` without a paid plan (`tools.updated` follows) */
  'tools.set': { params: z.object({ slugs: z.array(Slug).min(1).max(50), on: z.boolean() }), result: z.object({ added: z.array(z.string()) }) },
  /** a bot looks among the tools its person added */
  'agent.tools.find': { params: z.object({ query: z.string().max(300).default('') }).default({ query: '' }), result: z.object({ text: z.string() }) },
  /** what one takes and what a call would cost; nothing is run or paid */
  'agent.tools.price': { params: z.object({ tool: Slug, input: z.record(z.string(), z.unknown()).optional(), provider: z.string().max(80).optional() }), result: z.object({ text: z.string() }) },
  /** runs one, for one `input` or for each of `items`; what it cost is taken from the Usage Credits */
  'agent.tools.run': {
    params: z.object({ tool: Slug, input: z.record(z.string(), z.unknown()).optional(), items: z.array(z.record(z.string(), z.unknown())).min(1).max(500).optional(), provider: z.string().max(80).optional(), max_credits: z.number().positive().max(100_000).optional() }),
    result: z.object({ text: z.string(), isError: z.boolean().optional() }),
  },
} as const;

export const PaidToolsEvents = {
  /** the tools a person's bots have changed */
  'tools.updated': z.object({ added: z.array(z.string()) }),
} as const;
