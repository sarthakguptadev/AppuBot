/**
 * Self-hosted computers: an AppuBot of your own (a VPS, another PC) that this desktop app reaches and switches to,
 * like an AppuBot Cloud computer but without AppuBot's account backend. The other computer runs AppuBot (the desktop
 * app, or the headless server on a VPS: `apps/desktop/src/server`), shows a pairing link (`appubot://pair?…`, with
 * its addresses, a 6-digit code and its X25519 key), and this computer pairs with it over the end-to-end channel at
 * its `/secure` socket, as a phone does on the same Wi-Fi. The device token it gets is kept on this computer, sealed
 * with the OS keychain, and only the window reads it (`selfHosted.connection`, owner only).
 *
 * The window shows a self-hosted computer through the same client as a cloud computer (renderer `cloudClient.ts`):
 * its target is `self:<id>` where a cloud computer's is a team id, so the saved copies, files, pages and the outbox
 * work alike; nothing about it ever reaches AppuBot's account backend.
 */
import { z } from 'zod';
import { CloudConnectionSchema } from './cloud';

/** the target prefix a self-hosted computer takes where a cloud computer takes a team id */
export const SELF_HOSTED_PREFIX = 'self:';

/** whether a cloud client target (`team`) is a self-hosted computer's */
export function isSelfHostedTarget(team: string | null | undefined): team is string {
  return typeof team === 'string' && team.startsWith(SELF_HOSTED_PREFIX) && team.length > SELF_HOSTED_PREFIX.length;
}

/** the target of a self-hosted computer by its id */
export function selfHostedTarget(id: string): string {
  return `${SELF_HOSTED_PREFIX}${id}`;
}

/** the id of a self-hosted computer's target, or null for anything else */
export function selfHostedIdOf(team: string | null | undefined): string | null {
  return isSelfHostedTarget(team) ? team.slice(SELF_HOSTED_PREFIX.length) : null;
}

/** the most self-hosted computers this app keeps */
export const SELF_HOSTED_MAX = 20;

const SelfId = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const Name = z.string().trim().min(1).max(80);

/** A self-hosted computer as the window lists it: never its token. */
export const SelfHostedComputerSchema = z.object({
  id: SelfId,
  /** the name the person gave it, else the computer's own (`hostName`) */
  name: z.string(),
  /** the computer's own name, as its health line says */
  hostName: z.string(),
  /** `http://<host>:<port>` (or https) the channel is opened at (`<publicUrl>/secure`) */
  publicUrl: z.string(),
  /** `owner` when the other computer runs headless (it has no window of its own), else `full` */
  role: z.enum(['owner', 'full', 'limited']),
  pairedAt: z.number(),
});
export type SelfHostedComputer = z.infer<typeof SelfHostedComputerSchema>;

export const SelfHostedListSchema = z.object({ computers: z.array(SelfHostedComputerSchema) });
export type SelfHostedList = z.infer<typeof SelfHostedListSchema>;

export const SelfHostedMethods = {
  /** the self-hosted computers this app is paired with */
  'selfHosted.list': { params: z.object({}).default({}), result: SelfHostedListSchema },
  /**
   * Pair with another AppuBot from its pairing link (`appubot://pair?…`). `url`: the address to reach it at when the
   * link's own don't (a domain name, another port); `name`: what to call it here.
   */
  'selfHosted.add': {
    params: z.object({ link: z.string().min(1).max(4000), url: z.string().max(300).optional(), name: Name.optional() }),
    result: SelfHostedComputerSchema,
  },
  'selfHosted.rename': { params: z.object({ id: SelfId, name: Name }), result: SelfHostedComputerSchema },
  /** forget it here (the other computer keeps a device row until it is removed there) */
  'selfHosted.remove': { params: z.object({ id: SelfId }), result: z.object({ ok: z.literal(true) }) },
  /** how the window reaches it (null: not paired). Owner only; never in an event. */
  'selfHosted.connection': { params: z.object({ id: SelfId }), result: CloudConnectionSchema.nullable() },
  /**
   * Whether each one answers its health line now (asked at once, a few seconds at most): `up` with how long it took,
   * `down` when it doesn't answer. The computer menu's dot.
   */
  'selfHosted.status': {
    /** one computer alone; absent, all of them */
    params: z.object({ id: SelfId.optional() }).default({}),
    result: z.object({ computers: z.record(z.string(), z.object({ up: z.boolean(), ms: z.number().optional() })) }),
  },
  /** replies its bots sent since the person last looked at it, per computer (`remoteWatch`), the computer menu's number */
  'selfHosted.unread': { params: z.object({}).default({}), result: z.object({ counts: z.record(z.string(), z.number()) }) },
  /** the person is looking at it now: its count goes back to nothing */
  'selfHosted.seen': { params: z.object({ id: SelfId }), result: z.object({ ok: z.literal(true) }) },
} as const;

export const SelfHostedEvents = {
  'selfHosted.updated': SelfHostedListSchema,
  /** a bot on one of the other computers has something to say while this app is in front (`remoteWatch`) */
  /** a computer's unread count moved (`selfHosted.unread`) */
  'selfHosted.unread': z.object({ id: z.string(), count: z.number() }),
  'selfHosted.notice': z.object({ id: z.string(), computerId: z.string(), computerName: z.string(), title: z.string(), body: z.string(), level: z.enum(['info', 'success', 'warning', 'error']), threadId: z.string().optional() }),
} as const;
