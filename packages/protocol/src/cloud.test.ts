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
