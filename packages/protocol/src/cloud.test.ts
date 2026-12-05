/**
 * More than one computer on an account (`CloudWorkspace`): the additions are optional, the enums the shipped apps
 * check strictly are what they were, and an answer written for a later app still reads here.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  CloudAccountStatus, CloudAccountViewSchema, CloudCheckoutRequestSchema, CloudComputerRenameRequestSchema, CloudComputerState, CloudConnectionSchema, CloudErrorCode,
  CloudGatewayMethods, CloudOverviewSchema, CloudPlanId, CloudRegion, CloudWorkspaceSchema,
} from './cloud';
import {
  CloudGatewayState, CloudHeartbeatResponseSchema, CloudHeartbeatSchema, CloudServerClaimSchema, CloudServerClaimStatusSchema, CloudServerConfirmRequestSchema,
  CloudServerConnectionSchema, CloudServerGrantSchema, CloudServerRedeemRequestSchema, CloudServerRedeemResponseSchema,
} from './cloud';
import { CloudInfoSchema, NetRoute } from './entities';
import { createIdentity, roomIdForPublicKey, toBase64Url } from './connect';
import { makePairGrant, PAIR_GRANT_MAX } from './pairGrant';

const account = { id: 'acc_1', email: 'you@example.com', createdAt: 1, signupsOpen: true, emailVerified: true };
const computer = { state: 'running', noticeSeq: 0, computer: { id: 'cmp_1', region: 'us', publicUrl: 'https://a.example.com', hostName: 'Ada’s Cloud Computer', recentWakes: [] } };
const subscription = { status: 'active', plan: 'pro', interval: 'monthly', periodStart: 1, periodEnd: 2, cancelAtPeriodEnd: false };
const extra = { id: 'computer_2', name: 'Work', kind: 'cloud', status: 'active', plan: 'pro', interval: 'monthly', region: 'us', subscription, computer: { ...computer, computer: { ...computer.computer, id: 'cmp_2', hostName: 'Work' } } };
/** a kind a later backend may list: none of its own fields are known here, and it has no public address */
const server = { id: 'srv_1', name: 'Rack', kind: 'server', room: 'r_abc', key: 'k_abc', hostName: 'rack-1', specs: { cpu: 8, memory: 32, disk: 500 }, online: true, lastSeenAt: 5 };

describe('the enums the shipped apps check strictly', () => {
  it('are what they were', () => {
    expect(CloudPlanId.options).toEqual(['starter', 'pro', 'max', 'ultra', 'team', 'business', 'scale']);
    expect(CloudComputerState.options).toEqual(['none', 'provisioning', 'running', 'asleep', 'waking', 'stopped', 'on-hold', 'export-only', 'suspended', 'failed', 'deleted']);
    expect(CloudAccountStatus.options).toEqual(['active', 'past_due', 'on_hold', 'cancelling', 'ended', 'suspended', 'deleted']);
    expect(CloudRegion.options).toEqual(['us', 'eu', 'ap-south']);
    expect(CloudErrorCode.options).toEqual([
      'unauthorized', 'invalid_request', 'not_found', 'rate_limited', 'signups_closed', 'no_subscription', 'not_ready', 'on_hold', 'export_only', 'suspended', 'catalog_missing', 'provider_error', 'conflict', 'internal',
      'email_unverified', 'not_admin', 'seat_limit', 'plan_limit', 'last_admin', 'invite_invalid', 'repair_running',
    ]);
  });

  it('and so are the two a computer and its devices check', () => {
    expect(CloudGatewayState.options).toEqual(['ok', 'on-hold', 'export-only']);
    expect(NetRoute.options).toEqual(['tailscale', 'lan', 'local', 'connect', 'cloud']);
  });
});

describe('CloudOverview.computers', () => {
  it('is optional: an answer without it reads as before, with no key added', () => {
    const o = CloudOverviewSchema.parse({ account, computer, teams: [] });
    expect(o).toEqual({ account, computer, teams: [] });
    expect('computers' in o).toBe(false);
  });

  it('lists the person’s other computers, each with the same computer shape as the first', () => {
    const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [extra] });
    expect(o.computers).toEqual([extra]);
    expect(o.computer).toEqual(computer);
  });

  it('reads an entry of a kind added later as one it doesn’t know, beside the ones it does', () => {
    const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [extra, server] });
    expect(o.computers).toEqual([extra, { id: 'srv_1', name: 'Rack', kind: 'server' }]);
    expect(o.computers!.filter((c) => c.kind === 'cloud')).toEqual([extra]);
  });

  it('drops a field that doesn’t read, and a list that doesn’t read, never the whole answer', () => {
    const odd = { ...extra, status: 'some-later-status', plan: 'some-later-plan', computer: { state: 'some-later-state' } };
    const w = CloudWorkspaceSchema.parse(odd);
    expect(w).toMatchObject({ id: 'computer_2', name: 'Work', kind: 'cloud', interval: 'monthly' });
    expect(w.status).toBeUndefined();
    expect(w.plan).toBeUndefined();
    expect(w.computer).toBeUndefined();
    const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [{ name: 'no id' }] });
    expect(o.computers).toBeUndefined();
    expect(o.account).toEqual(account);
  });

  it('is left out by a schema from before it', () => {
    const before = z.object({ account: z.object({ id: z.string() }), computer: z.object({ state: z.string() }), teams: z.array(z.unknown()) });
    expect(before.parse({ account, computer, teams: [], computers: [extra, server] })).toEqual({ account: { id: 'acc_1' }, computer: { state: 'running' }, teams: [] });
  });
});

describe('the other additions', () => {
  it('the Mac’s view lists them with whether this Mac is paired', () => {
    const v = CloudAccountViewSchema.parse({ signedIn: true, paired: false, computers: [{ ...extra, paired: true }] });
    expect(v.computers).toEqual([{ ...extra, paired: true }]);
    expect('computers' in CloudAccountViewSchema.parse({ signedIn: true, paired: false })).toBe(false);
  });

  it('a method names one of them with `computer`, beside `team`', () => {
    const p = CloudGatewayMethods['cloudAccount.start'].params;
    expect(p.parse({})).toEqual({});
    expect(p.parse({ team: 'team_1' })).toEqual({ team: 'team_1' });
    expect(p.parse({ computer: 'computer_2' })).toEqual({ computer: 'computer_2' });
    expect(CloudGatewayMethods['cloudAccount.removeDevice'].params.parse({ computer: 'computer_2', id: 'dev_1' })).toEqual({ computer: 'computer_2', id: 'dev_1' });
  });

  it('a connection says which one it is for', () => {
    const c = { publicUrl: 'https://a.example.com', key: 'k', token: 't', deviceId: 'd', hostName: 'Work', role: 'owner', pairedAt: 1 };
    expect(CloudConnectionSchema.parse(c)).toEqual(c);
    expect(CloudConnectionSchema.parse({ ...c, computer: 'computer_2' })).toEqual({ ...c, computer: 'computer_2' });
  });

  it('a checkout may be for one more computer, with its name', () => {
    expect(CloudCheckoutRequestSchema.parse({ plan: 'pro', interval: 'monthly' })).toEqual({ plan: 'pro', interval: 'monthly' });
    expect(CloudCheckoutRequestSchema.parse({ plan: 'pro', interval: 'monthly', extra: true, name: '  Work  ' })).toEqual({ plan: 'pro', interval: 'monthly', extra: true, name: 'Work' });
    expect(CloudComputerRenameRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(CloudComputerRenameRequestSchema.parse({ name: ' Studio ' })).toEqual({ name: 'Studio' });
  });
});

describe('a person’s own servers', () => {
  const specs = { cpu: 4, memoryMb: 7964, diskGb: 160, os: 'Ubuntu 24.04' };
  const info = { hostName: 'rack-1', specs, online: true, lastSeenAt: 5, version: '2026.1210.1' };
  const own = { id: 'srv_1', name: 'Rack', kind: 'server', status: 'active', computer: { state: 'running', noticeSeq: 0 }, server: info };
  const room = roomIdForPublicKey(createIdentity().edPublic);
  const key = toBase64Url(createIdentity().xPublic);

  it('a server is an entry of the list with its own part, beside the computers AppuBot hosts', () => {
    const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [extra, own], servers: { slots: 2, used: 1 } });
    expect(o.computers).toEqual([extra, own]);
    expect(o.servers).toEqual({ slots: 2, used: 1 });
    expect(o.computer).toEqual(computer);
    expect(CloudWorkspaceSchema.parse({ ...own, computer: { state: 'stopped', noticeSeq: 0 }, server: { hostName: 'rack-1', specs, online: false } })).toEqual({ ...own, computer: { state: 'stopped', noticeSeq: 0 }, server: { hostName: 'rack-1', specs, online: false } });
  });

  it('every addition is optional: answers from before servers read as before, with no key added', () => {
    const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [extra] });
    expect(o).toEqual({ account, computer, teams: [], computers: [extra] });
    expect('servers' in o).toBe(false);
    expect('server' in o.computers![0]!).toBe(false);
    const beat = { busy: false, clients: 0, takeover: false, noticeSeq: 0 };
    expect(CloudHeartbeatSchema.parse(beat)).toEqual(beat);
    const answer = { state: 'ok', idleSleepSeconds: 600, noticeSeq: 0 };
    expect(CloudHeartbeatResponseSchema.parse(answer)).toEqual(answer);
    expect(CloudInfoSchema.parse({ state: 'ok', publicUrl: 'https://a.example.com' })).toEqual({ state: 'ok', publicUrl: 'https://a.example.com' });
    expect(CloudAccountViewSchema.parse({ signedIn: true, paired: false })).toEqual({ signedIn: true, paired: false });
  });

  it('a part that doesn’t read is dropped, never the entry, the list or the answer', () => {
    const odd = [
      { ...own, server: { ...info, specs: { cpu: 'many' } } }, { ...own, server: 'rack-1' }, { ...own, server: null }, { ...own, server: { hostName: 'rack-1', online: true } },
    ];
    for (const entry of odd) {
      const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [extra, entry], servers: { slots: 2, used: 1 } });
      expect(o.computers).toEqual([extra, { id: 'srv_1', name: 'Rack', kind: 'server', status: 'active', computer: { state: 'running', noticeSeq: 0 } }]);
      expect(o.servers).toEqual({ slots: 2, used: 1 });
    }
    // what is optional inside it goes alone
    expect(CloudWorkspaceSchema.parse({ ...own, server: { ...info, lastSeenAt: null, version: 7 } }).server).toEqual({ hostName: 'rack-1', specs, online: true });
    for (const servers of ['two', null, { slots: -1, used: 0 }, { slots: 2 }, []]) {
      const o = CloudOverviewSchema.parse({ account, computer, teams: [], computers: [extra, own], servers });
      expect(o.servers).toBeUndefined();
      expect(o.computers).toEqual([extra, own]);
    }
    expect(CloudAccountViewSchema.parse({ signedIn: true, paired: false, servers: 'two' }).servers).toBeUndefined();
  });

  it('a state or status a server may take later drops that field alone, since no value joins the lists above', () => {
    const w = CloudWorkspaceSchema.parse({ ...own, status: 'paused', computer: { state: 'offline', noticeSeq: 0 } });
    expect(w).toEqual({ id: 'srv_1', name: 'Rack', kind: 'server', server: info });
  });

  it('the Mac’s view lists a server with whether this Mac is paired, and the places the plans include', () => {
    const v = CloudAccountViewSchema.parse({ signedIn: true, paired: false, computers: [{ ...extra, paired: true }, { ...own, paired: false }], servers: { slots: 1, used: 1 } });
    expect(v.computers).toEqual([{ ...extra, paired: true }, { ...own, paired: false }]);
    expect(v.servers).toEqual({ slots: 1, used: 1 });
  });

  it('a claim: the code, how it stands, and the name it is confirmed under', () => {
    const claim = { id: 'clm_1', code: 'K7QM-9TDW-X2PH', expiresAt: 9, command: 'curl -fsSL https://account.example.com/server | sh -s -- K7QM-9TDW-X2PH' };
    expect(CloudServerClaimSchema.parse(claim)).toEqual(claim);
    expect(CloudServerClaimStatusSchema.parse({ state: 'waiting' })).toEqual({ state: 'waiting' });
    const found = { state: 'found', server: { id: 'srv_1', hostName: 'rack-1', specs, check: '4821' } };
    expect(CloudServerClaimStatusSchema.parse(found)).toEqual(found);
    expect(CloudServerClaimStatusSchema.parse({ state: 'done', server: found.server })).toEqual({ state: 'done', server: found.server });
    expect(CloudServerClaimStatusSchema.parse({ state: 'expired' })).toEqual({ state: 'expired' });
    expect(CloudServerClaimStatusSchema.safeParse({ state: 'lost' }).success).toBe(false);
    expect(CloudServerConfirmRequestSchema.parse({ name: '  Rack  ' })).toEqual({ name: 'Rack' });
    expect(CloudServerConfirmRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(CloudServerConfirmRequestSchema.safeParse({ name: 'x'.repeat(61) }).success).toBe(false);
  });

  it('what a server sends to use its code, and what it keeps from the answer', () => {
    const id = createIdentity();
    const request = { code: 'K7QM-9TDW-X2PH', edPublic: toBase64Url(id.edPublic), key: toBase64Url(id.xPublic), proof: toBase64Url(new Uint8Array(64).fill(1)), hostName: 'rack-1', specs, version: '2026.1210.1' };
    expect(CloudServerRedeemRequestSchema.parse(request)).toEqual(request);
    const digest = `sha256:${'5b'.repeat(32)}`;
    expect(CloudServerRedeemRequestSchema.parse({ ...request, imageDigest: digest })).toEqual({ ...request, imageDigest: digest });
    for (const wrong of [{ edPublic: 'short' }, { key: `${request.key}A` }, { proof: toBase64Url(new Uint8Array(63)) }, { hostName: '' }, { specs: { ...specs, cpu: 0 } }, { imageDigest: 'latest' }, { code: '' }]) {
      expect(CloudServerRedeemRequestSchema.safeParse({ ...request, ...wrong }).success).toBe(false);
    }
    const answer = { computerId: 'srv_1', ownerId: 'acc_1', backendToken: 'bt_x', backendUrl: 'https://account.example.com', grantKeys: [toBase64Url(createIdentity().edPublic), toBase64Url(createIdentity().edPublic)], check: '4821' };
    expect(CloudServerRedeemResponseSchema.parse(answer)).toEqual(answer);
    expect(CloudServerRedeemResponseSchema.safeParse({ ...answer, grantKeys: [] }).success).toBe(false);
    expect(CloudServerRedeemResponseSchema.safeParse({ ...answer, grantKeys: ['not a key'] }).success).toBe(false);
  });

  it('a grant’s answer has the room and the key in place of a code, hosts and a port', () => {
    const grant = makePairGrant(createIdentity().edSecret, { computer: 'srv_1', owner: 'acc_1', room, device: 'dev_1', role: 'owner', issuedAt: 1_800_000_000_000 });
    const answer = { grant, room, key, hostName: 'rack-1', role: 'owner', expiresAt: 1_800_000_300_000 };
    expect(CloudServerGrantSchema.parse(answer)).toEqual(answer);
    expect(CloudServerGrantSchema.safeParse({ ...answer, grant: 'g'.repeat(PAIR_GRANT_MAX + 1) }).success).toBe(false);
    expect(CloudServerGrantSchema.safeParse({ ...answer, room: 'https://a.example.com' }).success).toBe(false);
    expect(CloudServerGrantSchema.safeParse({ ...answer, role: 'limited' }).success).toBe(false);
  });

  it('a server’s heartbeat says what its machine and image are, and the answer may name the image to move to', () => {
    const beat = { busy: false, clients: 1, takeover: false, noticeSeq: 0, specs, image: { digest: 'sha256:aa', failed: 'sha256:bb' } };
    expect(CloudHeartbeatSchema.parse(beat)).toEqual(beat);
    expect(CloudHeartbeatSchema.parse({ ...beat, image: {} }).image).toEqual({});
    // a heartbeat is never lost to either
    const bad = CloudHeartbeatSchema.parse({ ...beat, specs: { cpu: -1 }, image: 'sha256:aa' });
    expect(bad).toEqual({ busy: false, clients: 1, takeover: false, noticeSeq: 0 });
    const answer = { state: 'ok', idleSleepSeconds: 0, noticeSeq: 0, update: { digest: `sha256:${'5b'.repeat(32)}` } };
    expect(CloudHeartbeatResponseSchema.parse(answer)).toEqual(answer);
    expect(CloudHeartbeatResponseSchema.parse({ ...answer, update: 'now' })).toEqual({ state: 'ok', idleSleepSeconds: 0, noticeSeq: 0 });
    expect(CloudHeartbeatResponseSchema.parse({ ...answer, update: { digest: 5 } })).toEqual({ state: 'ok', idleSleepSeconds: 0, noticeSeq: 0 });
    // a schema from before it leaves the key out
    const before = z.object({ state: CloudGatewayState, idleSleepSeconds: z.number(), noticeSeq: z.number() });
    expect(before.parse(answer)).toEqual({ state: 'ok', idleSleepSeconds: 0, noticeSeq: 0 });
  });

  it('a computer says where it runs in a plain word, and a server has no public address', () => {
    expect(CloudInfoSchema.parse({ state: 'ok', host: 'self' })).toEqual({ state: 'ok', host: 'self' });
    expect(CloudInfoSchema.parse({ state: 'ok', host: 'somewhere-later' })).toEqual({ state: 'ok', host: 'somewhere-later' });
    expect(CloudInfoSchema.parse({ state: 'on-hold', host: 7 })).toEqual({ state: 'on-hold' });
  });

  it('a server’s connection is its own shape; a cloud computer’s still needs its public address', () => {
    const c = { computer: 'srv_1', room, key, token: 't', deviceId: 'd', hostName: 'rack-1', role: 'owner', pairedAt: 1 };
    expect(CloudServerConnectionSchema.parse(c)).toEqual(c);
    expect(CloudServerConnectionSchema.safeParse({ ...c, room: 'r' }).success).toBe(false);
    expect(CloudConnectionSchema.safeParse(c).success).toBe(false);
    expect(Object.keys(CloudConnectionSchema.shape)).toEqual(['publicUrl', 'key', 'token', 'deviceId', 'hostName', 'role', 'pairedAt', 'team', 'computer']);
    expect(CloudConnectionSchema.safeParse({ publicUrl: 'not a url', key: 'k', token: 't', deviceId: 'd', hostName: 'h', role: 'owner', pairedAt: 1 }).success).toBe(false);
  });

  it('the Mac’s methods for a server: claim, how it stands, confirm, cancel, remove, connection', () => {
    const m = CloudGatewayMethods;
    expect(m['cloudAccount.serverClaim'].params.parse({})).toEqual({});
    expect(m['cloudAccount.serverClaimStatus'].params.parse({ id: 'clm_1' })).toEqual({ id: 'clm_1' });
    expect(m['cloudAccount.serverClaimConfirm'].params.parse({ id: 'clm_1', name: ' Rack ' })).toEqual({ id: 'clm_1', name: 'Rack' });
    expect(m['cloudAccount.serverClaimConfirm'].params.safeParse({ id: 'clm_1' }).success).toBe(false);
    expect(m['cloudAccount.serverClaimCancel'].params.parse({ id: 'clm_1' })).toEqual({ id: 'clm_1' });
    expect(m['cloudAccount.serverRemove'].params.parse({ computer: 'srv_1' })).toEqual({ computer: 'srv_1' });
    expect(m['cloudAccount.serverRemove'].params.safeParse({}).success).toBe(false);
    expect(m['cloudAccount.serverConnection'].params.parse({ computer: 'srv_1' })).toEqual({ computer: 'srv_1' });
    expect(m['cloudAccount.serverConnection'].result.parse(null)).toBeNull();
    expect(m['cloudAccount.serverClaimConfirm'].result.parse(own)).toEqual(own);
    // the method every app already calls for a cloud computer's connection is as it was
    expect(m['cloudAccount.connection'].result).toBeDefined();
    expect(m['cloudAccount.connection'].params.parse({ computer: 'computer_2' })).toEqual({ computer: 'computer_2' });
  });
});
