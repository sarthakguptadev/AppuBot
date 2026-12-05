/**
 * The pairing grant: what lets a device pair with a computer that runs on a person's own server. The
 * AppuBot account service (`POST /v1/servers/:id/grant`) signs one for a signed-in person's device, naming the
 * server, its owner, its room, the device and the role it pairs as; the device posts it to the server's `/api/pair`
 * inside the end-to-end channel (`PairGrantRequestSchema`), and the server checks it by itself, offline, against the
 * service's public keys it pinned when it was claimed. No pairing code is typed and the service never reaches the server.
 *
 * Text form: `g1.<payload>.<signature>`, both base64url; the payload is the JSON `{ c, a, r, d, o, n, i, e }`
 * (computer id, owner's account id, room id, device id, role, a 16-byte nonce in base64url, issued and expiry in Unix
 * seconds), the signature Ed25519 over PAIR_GRANT_CONTEXT followed by the payload's bytes. A grant is good once: the
 * server keeps each nonce it took until that grant's expiry and refuses it a second time.
 */
import { ed25519 } from '@noble/curves/ed25519';
import { randomBytes } from '@noble/hashes/utils';
import { fromBase64Url, ROOM_ID_RE, toBase64Url } from './connect';

export const PAIR_GRANT_CONTEXT = 'appubot-pair-grant-v1\n';
/** how long a grant lasts */
export const PAIR_GRANT_TTL_MS = 5 * 60_000;
/** how far behind the service's clock a server's may run: a grant is taken from this long before it was issued */
export const PAIR_GRANT_SKEW_MS = 2 * 60_000;
/** the longest grant text either end accepts */
export const PAIR_GRANT_MAX = 1024;

export type PairGrantRole = 'owner' | 'full';

export interface PairGrantClaims {
  /** the server it is for (`CloudWorkspace.id`) */
  computer: string;
  /** the person the server belongs to (their account id) */
  owner: string;
  /** the server's room (protocol `roomIdForPublicKey` of its key) */
  room: string;
  /** the id the device pairs as (the `device.id` it sends with the grant) */
  device: string;
  role: PairGrantRole;
  /** 16 random bytes, base64url: what tells one grant from another */
  nonce: string;
  /** when it was issued and when it runs out, ms since the epoch (whole seconds) */
  issuedAt: number;
  expiresAt: number;
}

/** why a grant was refused */
export type PairGrantRefusal = 'malformed' | 'signature' | 'computer' | 'owner' | 'room' | 'device' | 'not_yet_valid' | 'expired';
export type PairGrantCheck =
  | { ok: true; /** refuse this nonce from now until `expiresAt` */ nonce: string; role: PairGrantRole; expiresAt: number; claims: PairGrantClaims }
  | { ok: false; reason: PairGrantRefusal };

/** what the server holds a grant against: itself, the device asking, and its own clock */
export interface PairGrantExpect {
  computer: string;
  owner: string;
  room: string;
  /** the `device.id` sent beside the grant */
  device: string;
  /** ms since the epoch */
  now: number;
}

const enc = new TextEncoder();
const CONTEXT = enc.encode(PAIR_GRANT_CONTEXT);
const PART_RE = /^[A-Za-z0-9_-]+$/;
const NONCE_RE = /^[A-Za-z0-9_-]{22}$/;
const ID_MAX = 120;

function signed(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(CONTEXT.length + payload.length);
  out.set(CONTEXT, 0);
  out.set(payload, CONTEXT.length);
  return out;
}

/** The public key that checks grants signed with `secret` (what a server pins when it is claimed). */
export function pairGrantPublicKey(secret: Uint8Array): Uint8Array {
  return ed25519.getPublicKey(secret);
}

/**
 * The account service signs a grant with its 32-byte Ed25519 secret. `issuedAt` is its clock now; the grant runs out
 * PAIR_GRANT_TTL_MS later unless `expiresAt` says otherwise, and gets a fresh nonce unless one is given. Throws when
 * the claims are not ones a grant can carry (so nothing is issued that a server would refuse as malformed).
 */
export function makePairGrant(secret: Uint8Array, c: Omit<PairGrantClaims, 'nonce' | 'expiresAt'> & { nonce?: Uint8Array; expiresAt?: number }): string {
  const nonce = c.nonce ?? randomBytes(16);
  if (nonce.length !== 16) throw new Error('A pairing grant’s nonce is 16 bytes.');
  const payload = enc.encode(JSON.stringify({
    c: c.computer, a: c.owner, r: c.room, d: c.device, o: c.role, n: toBase64Url(nonce),
    i: Math.floor(c.issuedAt / 1000), e: Math.floor((c.expiresAt ?? c.issuedAt + PAIR_GRANT_TTL_MS) / 1000),
  }));
  const grant = `g1.${toBase64Url(payload)}.${toBase64Url(ed25519.sign(signed(payload), secret))}`;
  if (!readPairGrant(grant)) throw new Error('These are not claims a pairing grant can carry.');
  return grant;
}

const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= ID_MAX;
const isSeconds = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function parts(grant: string): { payload: Uint8Array; signature: Uint8Array } | null {
  if (typeof grant !== 'string' || grant.length > PAIR_GRANT_MAX) return null;
  const split = grant.split('.');
  if (split.length !== 3 || split[0] !== 'g1' || !PART_RE.test(split[1]!) || !PART_RE.test(split[2]!)) return null;
  const payload = fromBase64Url(split[1]!);
  const signature = fromBase64Url(split[2]!);
  if (!payload || !signature || signature.length !== 64) return null;
  return { payload, signature };
}

function claimsOf(payload: Uint8Array): PairGrantClaims | null {
  try {
    const j = JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown> | null;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
    if (!isId(j.c) || !isId(j.a) || !isId(j.d) || typeof j.r !== 'string' || !ROOM_ID_RE.test(j.r)) return null;
    if (j.o !== 'owner' && j.o !== 'full') return null;
    if (typeof j.n !== 'string' || !NONCE_RE.test(j.n) || !isSeconds(j.i) || !isSeconds(j.e)) return null;
    return { computer: j.c, owner: j.a, room: j.r, device: j.d, role: j.o, nonce: j.n, issuedAt: j.i * 1000, expiresAt: j.e * 1000 };
  } catch {
    return null;
  }
}

/** What a grant says, without checking its signature (an app reads when its own grant runs out). Null when it isn't one. */
export function readPairGrant(grant: string): PairGrantClaims | null {
  const p = parts(grant);
  return p ? claimsOf(p.payload) : null;
}

/**
 * Whether `grant` is one signed by any of `publicKeys` for this server (`computer`, `owner`, `room`), for the device
 * asking, at `now` (from PAIR_GRANT_SKEW_MS before it was issued until it runs out). Pure: no clock, network or disk.
 * A good one answers its nonce, which the caller must refuse if it has taken it before and keep until `expiresAt`.
 */
export function verifyPairGrant(grant: string, publicKeys: readonly Uint8Array[], expect: PairGrantExpect): PairGrantCheck {
  const p = parts(grant);
  const claims = p && claimsOf(p.payload);
  if (!p || !claims) return { ok: false, reason: 'malformed' };
  const message = signed(p.payload);
  const good = publicKeys.some((key) => {
    try { return key.length === 32 && ed25519.verify(p.signature, message, key); } catch { return false; }
  });
  if (!good) return { ok: false, reason: 'signature' };
  if (claims.computer !== expect.computer) return { ok: false, reason: 'computer' };
  if (claims.owner !== expect.owner) return { ok: false, reason: 'owner' };
  if (claims.room !== expect.room) return { ok: false, reason: 'room' };
  if (claims.device !== expect.device) return { ok: false, reason: 'device' };
  if (!Number.isFinite(expect.now) || expect.now < claims.issuedAt - PAIR_GRANT_SKEW_MS) return { ok: false, reason: 'not_yet_valid' };
  if (expect.now >= claims.expiresAt) return { ok: false, reason: 'expired' };
  return { ok: true, nonce: claims.nonce, role: claims.role, expiresAt: claims.expiresAt, claims };
}
