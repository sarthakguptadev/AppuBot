import { z } from 'zod';
import { Id, LiveInputSchema, Timestamp } from './entities';

/*
 * A bot's own browser: a Chromium of its own per bot, apart from the person's windows, with a profile that keeps its
 * sign-ins between tasks. The bot drives it with the browser tools (`browser.act`); a device watches it live
 * (`browser.watch`, `browser.frame`), takes control for a sign-in or a captcha (`browser.control`, the bot's steps
 * wait meanwhile) and hands it back.
 */

/** a reference to an element of the latest page snapshot ("e12") */
const Ref = z.string().min(1).max(32);

export const BrowserFillFieldSchema = z.object({
  ref: Ref,
  /** text for a text field, the option's label or value for a list, "true"/"false" for a checkbox or a radio */
  value: z.string().max(20000),
});

/** One thing the bot does in its browser. Every step that changes the page answers with a fresh snapshot. */
export const BrowserActionSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('open'), url: z.string().min(1).max(8000), newTab: z.boolean().optional() }),
  z.object({ do: z.literal('go'), to: z.enum(['back', 'forward', 'reload']) }),
  z.object({ do: z.literal('snapshot') }),
  z.object({ do: z.literal('click'), ref: Ref, double: z.boolean().optional(), button: z.enum(['left', 'right', 'middle']).optional() }),
  z.object({ do: z.literal('hover'), ref: Ref }),
  z.object({ do: z.literal('type'), ref: Ref, text: z.string().max(20000), submit: z.boolean().optional(), replace: z.boolean().optional() }),
  z.object({ do: z.literal('fill'), fields: z.array(BrowserFillFieldSchema).min(1).max(60) }),
  z.object({ do: z.literal('select'), ref: Ref, values: z.array(z.string().max(2000)).min(1).max(60) }),
  z.object({ do: z.literal('press'), key: z.string().min(1).max(60) }),
  z.object({ do: z.literal('scroll'), ref: Ref.optional(), direction: z.enum(['up', 'down', 'left', 'right']).optional(), amount: z.number().int().min(1).max(50).optional() }),
  z.object({ do: z.literal('wait'), text: z.string().max(500).optional(), gone: z.string().max(500).optional(), ms: z.number().int().min(50).max(30000).optional() }),
  z.object({ do: z.literal('tabs'), action: z.enum(['list', 'new', 'select', 'close']), index: z.number().int().min(0).max(99).optional(), url: z.string().max(8000).optional() }),
  z.object({ do: z.literal('screenshot'), fullPage: z.boolean().optional() }),
  z.object({ do: z.literal('upload'), ref: Ref, paths: z.array(z.string().min(1).max(4096)).min(1).max(20) }),
  z.object({ do: z.literal('downloads') }),
  /** the site refuses this browser (a sign-in that blocks automated browsers): the task moves to the person's own browser */
  z.object({ do: z.literal('handoff'), reason: z.string().max(500), url: z.string().max(8000).optional() }),
]);
export type BrowserAction = z.infer<typeof BrowserActionSchema>;

export const BrowserActResultSchema = z.object({
  ok: z.boolean(),
  text: z.string(),
  /** a picture of the page (base64), for `screenshot` */
  image: z.object({ data: z.string(), mimeType: z.string() }).optional(),
});
export type BrowserActResult = z.infer<typeof BrowserActResultSchema>;

export const BrowserTabSchema = z.object({ id: z.string().max(64), title: z.string().max(500), url: z.string().max(8000), active: z.boolean() });
export type BrowserTab = z.infer<typeof BrowserTabSchema>;

/** Who holds a bot's browser while they sign in or solve a captcha: the bot's steps wait meanwhile. */
export const BrowserControlSchema = z.object({ name: z.string().max(120), since: Timestamp });
export type BrowserControl = z.infer<typeof BrowserControlSchema>;

/**
 * A bot's browser as a device watching it sees it. `off`: not running (it starts at the bot's first step, or when a
 * device watches); `unavailable`: no browser can run here (`why` says what to install).
 */
export const BrowserViewSchema = z.object({
  botId: Id,
  state: z.enum(['off', 'starting', 'on', 'unavailable']),
  why: z.string().max(500).optional(),
  tabs: z.array(BrowserTabSchema).max(100),
  /** who holds it (`browser.control`), null while the bot has it */
  control: BrowserControlSchema.nullable(),
  /** this device holds control */
  mine: z.boolean().optional(),
  /** the bot is carrying out a step right now */
  busy: z.boolean(),
  /** the bot's last step, in a few words */
  last: z.string().max(200).optional(),
});
export type BrowserView = z.infer<typeof BrowserViewSchema>;

/** One picture of a bot's browser page, to a device watching it only. `width`/`height` are the page's, in CSS px. */
export const BrowserFrameSchema = z.object({
  botId: Id,
  seq: z.number().int(),
  /** base64 JPEG */
  data: z.string(),
  width: z.number(),
  height: z.number(),
  ts: Timestamp,
});
export type BrowserFrame = z.infer<typeof BrowserFrameSchema>;

/** The person's hand on a bot's browser while they hold it: live view's own input, 0..1 of the page picture. */
export const BrowserInputSchema = z.object({ botId: Id, input: LiveInputSchema });
export type BrowserInput = z.infer<typeof BrowserInputSchema>;

export const BrowserMethods = {
  /** a bot's step in its own browser (the bridge's browser tools) */
  'browser.act': { params: z.object({ action: BrowserActionSchema, threadId: Id.optional() }), result: BrowserActResultSchema },
  /** a bot's browser as it is now */
  'browser.status': { params: z.object({ botId: Id }), result: BrowserViewSchema },
  /**
   * this device starts (or stops) watching a bot's browser: `browser.frame` pictures and `browser.state` come to it
   * alone while it does. `start` opens the browser when it is off (to sign in to a site before the bot needs it).
   */
  'browser.watch': { params: z.object({ botId: Id, on: z.boolean(), start: z.boolean().optional() }), result: BrowserViewSchema },
  /** Take control (`on`) for this device, or hand it back; the bot's steps wait while someone holds it */
  'browser.control': { params: z.object({ botId: Id, on: z.boolean() }), result: BrowserViewSchema },
  /** the person's input while they hold it */
  'browser.input': { params: BrowserInputSchema, result: z.object({ ok: z.literal(true) }) },
  /** closes the bot's browser now (its sign-ins stay); `forget` also signs it out of everything (its profile goes) */
  'browser.close': { params: z.object({ botId: Id, forget: z.boolean().optional() }), result: BrowserViewSchema },
} as const;

export const BrowserEvents = {
  'browser.frame': BrowserFrameSchema,
  'browser.state': BrowserViewSchema,
} as const;
