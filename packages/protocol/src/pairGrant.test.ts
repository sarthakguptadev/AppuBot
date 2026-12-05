import { describe, expect, it } from 'vitest';
import { ed25519 } from '@noble/curves/ed25519';
import { createIdentity, fromBase64Url, roomIdForPublicKey, toBase64Url } from './connect';
import { makeConnectTicket } from './connectTicket';
import {
  makePairGrant, pairGrantPublicKey, readPairGrant, verifyPairGrant, PAIR_GRANT_CONTEXT, PAIR_GRANT_MAX, PAIR_GRANT_SKEW_MS, PAIR_GRANT_TTL_MS,
} from './pairGrant';
import { PairGrantRequestSchema, PairRequestSchema } from './wire';

const secret = ed25519.utils.randomPrivateKey();
const pub = pairGrantPublicKey(secret);
const otherSecret = ed25519.utils.randomPrivateKey();
const otherPub = pairGrantPublicKey(otherSecret);
const room = roomIdForPublicKey(createIdentity().edPublic);
const now = 1_800_000_000_000;
const claims = { computer: 'srv_1', owner: 'acc_1', room, device: 'dev_phone_1', role: 'owner' as const, issuedAt: now };
const expect1 = { computer: 'srv_1', owner: 'acc_1', room, device: 'dev_phone_1', now };
const grant = makePairGrant(secret, claims);

/** a grant whose payload is exactly `payload`, signed like a real one */
function signedWith(payload: unknown, key = secret, context = PAIR_GRANT_CONTEXT): string {
  const bytes = new TextEncoder().encode(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const ctx = new TextEncoder().encode(context);
  const message = new Uint8Array(ctx.length + bytes.length);
  message.set(ctx, 0);
  message.set(bytes, ctx.length);
  return `g1.${toBase64Url(bytes)}.${toBase64Url(ed25519.sign(message, key))}`;
}
const payload = { c: 'srv_1', a: 'acc_1', r: room, d: 'dev_phone_1', o: 'owner', n: toBase64Url(new Uint8Array(16).fill(7)), i: now / 1000, e: now / 1000 + 300 };

describe('pairing grant: what it is', () => {
  it('is g1.<payload>.<signature> in base64url, within the longest either end takes', () => {
    const [v, p, s, ...rest] = grant.split('.');
    expect(v).toBe('g1');
    expect(rest).toEqual([]);
    expect(p).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(fromBase64Url(s!)!.length).toBe(64);
    expect(grant.length).toBeLessThanOrEqual(PAIR_GRANT_MAX);
    expect(PAIR_GRANT_MAX).toBe(1024);
    expect(PAIR_GRANT_TTL_MS).toBe(5 * 60_000);
    expect(PAIR_GRANT_SKEW_MS).toBe(2 * 60_000);
    expect(PAIR_GRANT_CONTEXT).toBe('appubot-pair-grant-v1\n');
  });

  it('carries { c, a, r, d, o, n, i, e } and nothing else', () => {
    const j = JSON.parse(new TextDecoder().decode(fromBase64Url(grant.split('.')[1]!)!));
    expect(Object.keys(j)).toEqual(['c', 'a', 'r', 'd', 'o', 'n', 'i', 'e']);
    expect(j).toMatchObject({ c: 'srv_1', a: 'acc_1', r: room, d: 'dev_phone_1', o: 'owner', i: now / 1000, e: (now + PAIR_GRANT_TTL_MS) / 1000 });
    expect(fromBase64Url(j.n)!.length).toBe(16);
  });

  it('round-trips its claims, in whole seconds', () => {
    const c = readPairGrant(grant)!;
    expect(c).toEqual({ ...claims, nonce: c.nonce, expiresAt: now + PAIR_GRANT_TTL_MS });
    expect(readPairGrant(makePairGrant(secret, { ...claims, issuedAt: now + 999, expiresAt: now + 60_999 }))).toMatchObject({ issuedAt: now, expiresAt: now + 60_000 });
  });

  it('has a fresh nonce each time, or the one it was given', () => {
    const a = readPairGrant(makePairGrant(secret, claims))!.nonce, b = readPairGrant(makePairGrant(secret, claims))!.nonce;
    expect(a).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(a).not.toBe(b);
    const fixed = new Uint8Array(16).fill(7);
    expect(readPairGrant(makePairGrant(secret, { ...claims, nonce: fixed }))!.nonce).toBe(toBase64Url(fixed));
  });

  it('is not made from claims a server would refuse', () => {
    expect(() => makePairGrant(secret, { ...claims, nonce: new Uint8Array(8) })).toThrow();
    expect(() => makePairGrant(secret, { ...claims, room: 'not-a-room' })).toThrow();
    expect(() => makePairGrant(secret, { ...claims, device: '' })).toThrow();
    expect(() => makePairGrant(secret, { ...claims, computer: '' })).toThrow();
    expect(() => makePairGrant(secret, { ...claims, owner: 'a'.repeat(121) })).toThrow();
    expect(() => makePairGrant(secret, { ...claims, role: 'limited' as never })).toThrow();
    expect(() => makePairGrant(secret, { ...claims, issuedAt: -5 })).toThrow();
    // every id at its longest still fits
    const long = makePairGrant(secret, { ...claims, computer: 'c'.repeat(120), owner: 'a'.repeat(120), device: 'd'.repeat(120) });
    expect(long.length).toBeLessThanOrEqual(PAIR_GRANT_MAX);
    expect(verifyPairGrant(long, [pub], { ...expect1, computer: 'c'.repeat(120), owner: 'a'.repeat(120), device: 'd'.repeat(120) }).ok).toBe(true);
  });
});

describe('pairing grant: a good one', () => {
  it('verifies, and answers its nonce, role and expiry', () => {
    const r = verifyPairGrant(grant, [pub], expect1);
    const c = readPairGrant(grant)!;
    expect(r).toEqual({ ok: true, nonce: c.nonce, role: 'owner', expiresAt: now + PAIR_GRANT_TTL_MS, claims: c });
  });

  it('says which role it pairs as', () => {
    const r = verifyPairGrant(makePairGrant(secret, { ...claims, role: 'full' }), [pub], expect1);
    expect(r.ok && r.role).toBe('full');
  });

  it('the same grant answers the same nonce every time, so the caller can refuse it a second time', () => {
    const seen = new Set<string>();
    const take = (g: string): boolean => {
      const r = verifyPairGrant(g, [pub], expect1);
      if (!r.ok || seen.has(r.nonce)) return false;
      seen.add(r.nonce);
      return true;
    };
    expect(take(grant)).toBe(true);
    expect(take(grant)).toBe(false);
    expect(take(makePairGrant(secret, claims))).toBe(true);
  });

  it('is checked against any of the pinned keys', () => {
    expect(verifyPairGrant(grant, [otherPub, pub], expect1).ok).toBe(true);
    expect(verifyPairGrant(grant, [pub, otherPub], expect1).ok).toBe(true);
    expect(verifyPairGrant(makePairGrant(otherSecret, claims), [pub, otherPub], expect1).ok).toBe(true);
  });

  it('a pinned key that is not a key is passed over, not thrown on', () => {
    expect(verifyPairGrant(grant, [new Uint8Array(0), new Uint8Array(31), new Uint8Array(32).fill(255), pub], expect1).ok).toBe(true);
    expect(verifyPairGrant(grant, [new Uint8Array(0), new Uint8Array(33)], expect1)).toEqual({ ok: false, reason: 'signature' });
  });
});

describe('pairing grant: each thing it must name', () => {
  it('another computer', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, computer: 'srv_2' })).toEqual({ ok: false, reason: 'computer' });
  });
  it('another owner', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, owner: 'acc_2' })).toEqual({ ok: false, reason: 'owner' });
  });
  it('another room', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, room: roomIdForPublicKey(createIdentity().edPublic) })).toEqual({ ok: false, reason: 'room' });
  });
  it('another device', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, device: 'dev_phone_2' })).toEqual({ ok: false, reason: 'device' });
    expect(verifyPairGrant(grant, [pub], { ...expect1, device: '' })).toEqual({ ok: false, reason: 'device' });
  });
  it('a grant made for another server, owner, room or device is refused by this one', () => {
    for (const [field, reason] of [['computer', 'computer'], ['owner', 'owner'], ['device', 'device']] as const) {
      expect(verifyPairGrant(makePairGrant(secret, { ...claims, [field]: 'someone_else' }), [pub], expect1)).toEqual({ ok: false, reason });
    }
    expect(verifyPairGrant(makePairGrant(secret, { ...claims, room: roomIdForPublicKey(createIdentity().edPublic) }), [pub], expect1)).toEqual({ ok: false, reason: 'room' });
  });
});

describe('pairing grant: its time', () => {
  it('runs out at its expiry', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: now + PAIR_GRANT_TTL_MS - 1 }).ok).toBe(true);
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: now + PAIR_GRANT_TTL_MS })).toEqual({ ok: false, reason: 'expired' });
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: now + 24 * 3600_000 })).toEqual({ ok: false, reason: 'expired' });
  });
  it('is taken from two minutes before it was issued (a server’s clock may run behind), no earlier', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: now - PAIR_GRANT_SKEW_MS }).ok).toBe(true);
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: now - PAIR_GRANT_SKEW_MS - 1 })).toEqual({ ok: false, reason: 'not_yet_valid' });
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: 0 })).toEqual({ ok: false, reason: 'not_yet_valid' });
  });
  it('a time that is not a number is no time', () => {
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: Number.NaN }).ok).toBe(false);
    expect(verifyPairGrant(grant, [pub], { ...expect1, now: Number.POSITIVE_INFINITY }).ok).toBe(false);
  });
  it('one that runs out before it starts is never good', () => {
    const g = signedWith({ ...payload, e: payload.i - 600 });
    for (const at of [now - 700_000, now - 600_000, now - 100_000, now, now + 100_000]) expect(verifyPairGrant(g, [pub], { ...expect1, now: at }).ok).toBe(false);
  });
});

describe('pairing grant: its signature', () => {
  it('another key', () => {
    expect(verifyPairGrant(grant, [otherPub], expect1)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyPairGrant(makePairGrant(otherSecret, claims), [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
  });
  it('no pinned key at all', () => {
    expect(verifyPairGrant(grant, [], expect1)).toEqual({ ok: false, reason: 'signature' });
  });
  it('any change to the payload', () => {
    const [v, , s] = grant.split('.');
    for (const change of [{ o: 'full' }, { d: 'dev_phone_2' }, { e: payload.e + 3600 }, { c: 'srv_2' }, { a: 'acc_2' }, { n: toBase64Url(new Uint8Array(16).fill(9)) }]) {
      const j = JSON.parse(new TextDecoder().decode(fromBase64Url(grant.split('.')[1]!)!));
      const forged = toBase64Url(new TextEncoder().encode(JSON.stringify({ ...j, ...change })));
      expect(verifyPairGrant(`${v}.${forged}.${s}`, [pub], { ...expect1, ...('d' in change ? { device: 'dev_phone_2' } : {}), ...('c' in change ? { computer: 'srv_2' } : {}), ...('a' in change ? { owner: 'acc_2' } : {}) })).toEqual({ ok: false, reason: 'signature' });
    }
  });
  it('a signature from another grant, and one with a flipped bit', () => {
    const [v, p, s] = grant.split('.');
    const other = makePairGrant(secret, claims).split('.')[2];
    expect(verifyPairGrant(`${v}.${p}.${other}`, [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
    const sig = fromBase64Url(s!)!;
    sig[10] = sig[10]! ^ 1;
    expect(verifyPairGrant(`${v}.${p}.${toBase64Url(sig)}`, [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
  });
  it('the right payload signed for another purpose', () => {
    expect(verifyPairGrant(signedWith(payload, secret, 'appubot-connect-ticket-v1\n'), [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyPairGrant(signedWith(payload, secret, ''), [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyPairGrant(signedWith(payload), [pub], expect1).ok).toBe(true);
  });
  it('the signature is checked before anything it says is believed', () => {
    const forged = signedWith({ ...payload, c: 'srv_2' }, otherSecret);
    expect(verifyPairGrant(forged, [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
    expect(verifyPairGrant(signedWith({ ...payload, e: 1 }, otherSecret), [pub], expect1)).toEqual({ ok: false, reason: 'signature' });
  });
});

describe('pairing grant: text that is not one', () => {
  const [v, p, s] = grant.split('.') as [string, string, string];
  const bad = (g: string): void => {
    expect(readPairGrant(g)).toBeNull();
    expect(verifyPairGrant(g, [pub], expect1)).toEqual({ ok: false, reason: 'malformed' });
  };

  it('cut short', () => {
    bad('');
    bad('g1');
    bad('g1.');
    bad(`g1.${p}`);
    bad(`g1.${p}.`);
    bad(`g1..${s}`);
    bad(`${v}.${p}.${s.slice(0, -1)}`);
    bad(`${v}.${p}.${s.slice(0, 40)}`);
    bad(`${v}.${p.slice(0, 20)}.${s}`);
    for (let n = 0; n < grant.length; n += 7) expect(verifyPairGrant(grant.slice(0, n), [pub], expect1).ok).toBe(false);
  });

  it('too long', () => {
    const big = signedWith({ ...payload, pad: 'x'.repeat(900) });
    expect(big.length).toBeGreaterThan(PAIR_GRANT_MAX);
    bad(big);
    bad(grant + 'A'.repeat(PAIR_GRANT_MAX));
    // right at the limit it is still read
    let atLimit = '';
    for (let pad = 400; pad < 700 && atLimit.length !== PAIR_GRANT_MAX; pad++) atLimit = signedWith({ ...payload, pad: 'x'.repeat(pad) });
    expect(atLimit.length).toBe(PAIR_GRANT_MAX);
    expect(verifyPairGrant(atLimit, [pub], expect1).ok).toBe(true);
  });

  it('another version, more parts, or characters that are not base64url', () => {
    bad(`v1.${p}.${s}`);
    bad(`g2.${p}.${s}`);
    bad(`G1.${p}.${s}`);
    bad(`${grant}.extra`);
    bad(`g1.${p}.${s}.`);
    bad(` ${grant}`);
    bad(`${grant}\n`);
    bad(`g1.${p}=.${s}`);
    bad(`g1.${p}.${s}==`);
    bad(`g1.${p.replace(/[-_]/g, '+')}+.${s}`);
    bad(`g1.${p}.${'*'.repeat(86)}`);
    bad('nonsense');
    bad(makeConnectTicket(secret, { room, account: 'acc_1', expiresAt: now + 60_000 }));
    bad(null as never);
    bad(undefined as never);
    bad(12 as never);
  });

  it('a signature of the wrong length', () => {
    bad(`g1.${p}.${toBase64Url(new Uint8Array(63))}`);
    bad(`g1.${p}.${toBase64Url(new Uint8Array(65))}`);
  });

  it('a payload that is not the schema, even signed with the right key', () => {
    const not = (pl: unknown): void => bad(signedWith(pl));
    not('not json');
    not('');
    not('null');
    not('[]');
    not('"g1"');
    not('7');
    not([payload]);
    for (const k of ['c', 'a', 'r', 'd', 'o', 'n', 'i', 'e'] as const) {
      const { [k]: _gone, ...rest } = payload;
      not(rest);
      not({ ...payload, [k]: null });
      not({ ...payload, [k]: { x: 1 } });
    }
    not({ ...payload, c: '' });
    not({ ...payload, a: '' });
    not({ ...payload, d: '' });
    not({ ...payload, c: 7 });
    not({ ...payload, d: 'd'.repeat(121) });
    not({ ...payload, r: 'short' });
    not({ ...payload, r: room.toUpperCase() });
    not({ ...payload, r: `${room}a` });
    not({ ...payload, o: 'limited' });
    not({ ...payload, o: 'Owner' });
    not({ ...payload, o: '' });
    not({ ...payload, n: '' });
    not({ ...payload, n: toBase64Url(new Uint8Array(15)) });
    not({ ...payload, n: toBase64Url(new Uint8Array(17)) });
    not({ ...payload, n: '!'.repeat(22) });
    not({ ...payload, i: '1800000000' });
    not({ ...payload, e: '1800000300' });
    not({ ...payload, i: 1.5 });
    not({ ...payload, e: -1 });
    not({ ...payload, e: 1e300 });
    not(JSON.stringify(payload).replace(/"e":\d+/, '"e":1e999'));
  });

  it('a key it does not know in the payload is let through (a later service may say more)', () => {
    expect(verifyPairGrant(signedWith({ ...payload, x: 'later' }), [pub], expect1).ok).toBe(true);
  });
});

describe('POST /api/pair: a code or a grant', () => {
  const device = { id: 'dev_phone_1', name: 'Asha’s iPhone', platform: 'ios', appVersion: '2026.1202.1' };

  it('{ code, device } parses exactly as before', () => {
    const body = { code: '482913', device };
    expect(PairRequestSchema.parse(body)).toEqual(body);
    expect(Object.keys(PairRequestSchema.shape)).toEqual(['code', 'device']);
    expect(PairRequestSchema.parse({ code: '482913', device: { id: 'd', name: 'Mac', platform: 'desktop' } })).toEqual({ code: '482913', device: { id: 'd', name: 'Mac', platform: 'desktop' } });
    expect(PairRequestSchema.safeParse({ code: '48291', device }).success).toBe(false);
    expect(PairRequestSchema.safeParse({ code: '4829133', device }).success).toBe(false);
    expect(PairRequestSchema.safeParse({ device }).success).toBe(false);
    expect(PairRequestSchema.safeParse({ code: '482913' }).success).toBe(false);
    // a grant beside the code changes nothing about it
    expect(PairRequestSchema.parse({ ...body, grant })).toEqual(body);
  });

  it('{ grant, device } is the other body, and neither reads as the other', () => {
    expect(PairGrantRequestSchema.parse({ grant, device })).toEqual({ grant, device });
    expect(PairRequestSchema.safeParse({ grant, device }).success).toBe(false);
    expect(PairGrantRequestSchema.safeParse({ code: '482913', device }).success).toBe(false);
    expect(PairGrantRequestSchema.safeParse({ grant: '', device }).success).toBe(false);
    expect(PairGrantRequestSchema.safeParse({ grant: 'g'.repeat(PAIR_GRANT_MAX + 1), device }).success).toBe(false);
    expect(PairGrantRequestSchema.safeParse({ grant: 'g'.repeat(PAIR_GRANT_MAX), device }).success).toBe(true);
    expect(PairGrantRequestSchema.safeParse({ grant }).success).toBe(false);
  });
});
