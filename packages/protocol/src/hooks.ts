/**
 * Webhooks that start a routine: the contract between the computer, the relay (connect.appubot.com, for a computer that
 * dials it) and the account service (account.appubot.com, for an AppuBot computer, which may be asleep).
 *
 * A routine with a webhook gets an id (`HOOK_ID_RE`) and a key (`HOOK_KEY_RE`), both made on the computer; only the
 * computer keeps the key. Its address is `<base>/<id>/<key>`, where the base names the computer:
 *  - a computer on the relay: `https://connect.appubot.com/hook/<room>`; the relay hands each POST to the computer over
 *    its `/host` socket (`HookRelayRequest`, answered by `HookRelayReply`) and answers the caller with what it said;
 *  - an AppuBot computer: `https://account.appubot.com/hook/<computer id>` (the heartbeat's `hookBase`); the account
 *    service passes each POST on to the computer's own address, which wakes it, at `HOOK_PATH<id>/<key>`.
 * A caller that signs its bodies can leave the key out of the address and send `sha256=<hex HMAC-SHA256(key, body)>` in
 * one of `HOOK_SIGNATURE_HEADERS` instead. Every hop limits the body to HOOK_BODY_MAX; the computer checks the key,
 * drops repeats and limits how often a routine starts.
 */
import { z } from 'zod';

/** the most a webhook may send (bytes of body) */
export const HOOK_BODY_MAX = 256 * 1024;
/** a webhook's id: 20 base32 characters (100 bits) */
export const HOOK_ID_RE = /^[a-z2-7]{20}$/;
/** a webhook's key: 32 random bytes, base64url */
export const HOOK_KEY_RE = /^[A-Za-z0-9_-]{43}$/;
/** where a webhook arrives on a computer's own address (an AppuBot computer's public port), and on the relay */
export const HOOK_PATH = '/hook/';
/** what a computer on the relay says it can do in its `auth` message, so the relay hands it webhooks */
export const HOOK_CAPABILITY = 'hooks';
/** how long the relay and the account service wait for the computer's answer */
export const HOOK_ANSWER_MS = 20_000;

/** signature headers a caller may send instead of putting the key in the address (ours, and GitHub's) */
export const HOOK_SIGNATURE_HEADERS = ['x-appubot-signature', 'x-hub-signature-256'] as const;
/** headers that name one delivery, so a delivery sent twice starts the routine once */
export const HOOK_DELIVERY_HEADERS = ['idempotency-key', 'x-github-delivery', 'webhook-id', 'x-webhook-id', 'x-request-id', 'x-delivery-id'] as const;
/** the only headers passed on to the computer (lower case), each cut to HOOK_HEADER_MAX */
export const HOOK_HEADERS: readonly string[] = ['content-type', 'user-agent', 'x-github-event', 'x-event-type', 'x-event-key', ...HOOK_SIGNATURE_HEADERS, ...HOOK_DELIVERY_HEADERS];
export const HOOK_HEADER_MAX = 512;

/** The headers worth passing on, lower case and cut short. */
export function hookHeaders(get: (name: string) => string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const h of HOOK_HEADERS) {
    const v = get(h);
    if (v) out[h] = v.slice(0, HOOK_HEADER_MAX);
  }
  return out;
}

/** relay → computer: one POST to one of its webhooks (`body` base64; `key` when the address carried one) */
export const HookRelayRequestSchema = z.object({
  t: z.literal('hook'),
  id: z.string().min(1).max(32),
  hook: z.string().regex(HOOK_ID_RE),
  key: z.string().max(64).optional(),
  ip: z.string().max(64).default(''),
  headers: z.record(z.string(), z.string().max(HOOK_HEADER_MAX)).default({}),
  body: z.string().max(Math.ceil(HOOK_BODY_MAX / 3) * 4 + 4).default(''),
});
export type HookRelayRequest = z.infer<typeof HookRelayRequestSchema>;

/** computer → relay: what to answer the caller (`body`: a small JSON text) */
export const HookRelayReplySchema = z.object({
  t: z.literal('hook-reply'),
  id: z.string().min(1).max(32),
  status: z.number().int().min(200).max(599),
  body: z.string().max(2048).optional(),
});
export type HookRelayReply = z.infer<typeof HookRelayReplySchema>;

/** `https://…` for the relay's `wss://…` address */
export function relayHttpBase(relayUrl: string): string {
  return relayUrl.replace(/^ws(s?):\/\//, 'http$1://').replace(/\/+$/, '');
}

/** A webhook's address: its base (one per computer), its id, and the key when it is to be shown. */
export function hookUrl(base: string, hookId: string, key?: string): string {
  return `${base.replace(/\/+$/, '')}/${hookId}${key ? `/${key}` : ''}`;
}
