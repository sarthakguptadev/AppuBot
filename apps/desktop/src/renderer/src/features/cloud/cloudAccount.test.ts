/**
 * `buyCloud`: a discount code goes to the Mac's checkout trimmed, a blank one not at all, and a plan picked while
 * signed out keeps its code through the sign-in.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloudAccountView } from '@appubot/protocol';

const calls: { method: string; params: unknown }[] = [];
/** the code the Mac refuses one more computer with (null: it answers a checkout) */
let refuseAdd: string | null = null;
/** the Mac's sign-out fails (its gateway didn't answer) */
let failSignOut = false;
const openedLinks: string[] = [];

vi.mock('../../lib/native', () => ({ native: () => ({ openExternal: async (url: string) => { openedLinks.push(url); } }) }));
vi.mock('../../lib/gateway', async (orig) => {
  const real = await orig<typeof import('../../lib/gateway')>();
  return {
    ...real,
    localGateway: () => ({
      call: async (method: string, params: unknown) => {
        calls.push({ method, params });
        if (method === 'cloudAccount.signOut' && failSignOut) throw new Error('No answer.');
        if (method === 'cloudAccount.checkout') return { checkoutUrl: 'https://checkout.test/x', sessionId: 'cks_test' };
        if (method === 'cloudAccount.addComputer') { if (refuseAdd) throw new real.GatewayError(refuseAdd, 'Refused.'); return { checkoutUrl: 'https://checkout.test/more', sessionId: 'cks_more' }; }
        if (method === 'cloudAccount.renameComputer') return { id: (params as { computer: string }).computer, name: (params as { name: string }).name, kind: 'cloud' };
        return {};
      },
    }),
  };
});

import { addComputer, buyCloud, cancelPlanChange, openBilling, renameComputer, signOutOfCloud, target, useCloud } from './cloudAccount';

const checkouts = () => calls.filter((c) => c.method === 'cloudAccount.checkout').map((c) => c.params);
const signedIn = { signedIn: true } as CloudAccountView;

beforeEach(() => {
  calls.length = 0;
  useCloud.setState({ view: signedIn, busy: {} });
});

describe('buyCloud', () => {
  it('sends the code trimmed', async () => {
    await buyCloud('pro', 'monthly', undefined, '  FRIENDS20 ');
    expect(checkouts()).toEqual([{ plan: 'pro', interval: 'monthly', code: 'FRIENDS20' }]);
  });

  it('leaves a blank code out', async () => {
    await buyCloud('pro', 'yearly', undefined, '   ');
    await buyCloud('team', 'monthly', 5);
    expect(checkouts()).toEqual([{ plan: 'pro', interval: 'yearly' }, { plan: 'team', interval: 'monthly', members: 5 }]);
  });

  it('keeps the code of a plan picked while signed out', async () => {
    useCloud.setState({ view: { signedIn: false } as CloudAccountView });
    await buyCloud('starter', 'monthly', undefined, ' WELCOME ');
    expect(calls.map((c) => c.method)).toEqual(['cloudAccount.signIn']);
    useCloud.setState({ view: signedIn });
    await vi.waitFor(() => expect(checkouts()).toEqual([{ plan: 'starter', interval: 'monthly', code: 'WELCOME' }]));
  });

  it('drops a plan picked while signed out once that sign-in is given up', async () => {
    useCloud.setState({ view: { signedIn: false } as CloudAccountView });
    await buyCloud('pro', 'monthly');
    useCloud.setState({ view: { signedIn: false, signingIn: true } as CloudAccountView });
    useCloud.setState({ view: { signedIn: false } as CloudAccountView });
    useCloud.setState({ view: signedIn });
    await new Promise((r) => setTimeout(r, 0));
    expect(checkouts()).toEqual([]);
  });
});

describe('signing out', () => {
  beforeEach(() => { failSignOut = false; });

  it('says so once the Mac has signed out', async () => {
    expect(await signOutOfCloud()).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(['cloudAccount.signOut', 'cloudAccount.status']);
  });

  it('says it failed, so nothing is dropped, when the Mac could not sign out', async () => {
    failSignOut = true;
    expect(await signOutOfCloud()).toBe(false);
    expect(calls.map((c) => c.method)).toEqual(['cloudAccount.signOut']);
  });
});

describe('one more computer of the person\'s own', () => {
  const extra = (id: string) => ({ id, name: id, kind: 'cloud', status: 'active' as const, paired: false });
  beforeEach(() => {
    refuseAdd = null;
    openedLinks.length = 0;
    useCloud.setState({ view: { ...signedIn, computers: [extra('ws_1'), extra('ws_2')] }, busy: {}, addRefusedAt: undefined });
  });

  it('is added through its own call, never the first plan\'s checkout, and its checkout opens in the browser', async () => {
    expect(await addComputer('pro', 'yearly')).toBe(true);
    expect(calls).toEqual([{ method: 'cloudAccount.addComputer', params: { plan: 'pro', interval: 'yearly' } }]);
    expect(checkouts()).toEqual([]);
    expect(openedLinks).toEqual(['https://checkout.test/more']);
    expect(useCloud.getState().addRefusedAt).toBeUndefined();
  });

  it('refused at the most: none is offered again while they hold as many', async () => {
    refuseAdd = 'plan_limit';
    expect(await addComputer('starter', 'monthly')).toBe(false);
    expect(openedLinks).toEqual([]);
    expect(useCloud.getState().addRefusedAt).toBe(2);
    // any other refusal changes nothing about what is offered
    useCloud.setState({ addRefusedAt: undefined });
    refuseAdd = 'on_hold';
    expect(await addComputer('starter', 'monthly')).toBe(false);
    expect(useCloud.getState().addRefusedAt).toBeUndefined();
  });

  it('is named to the Mac by its id on every call about it, a team by its id, the first by nothing', async () => {
    expect(target('c:ws_1')).toEqual({ computer: 'ws_1' });
    expect(target('team_acme')).toEqual({ team: 'team_acme' });
    expect(target()).toEqual({});
    await openBilling('c:ws_1');
    await cancelPlanChange('c:ws_1');
    await renameComputer('ws_1', 'Research');
    expect(calls.filter((c) => c.method !== 'cloudAccount.status').slice(0, 3)).toEqual([
      { method: 'cloudAccount.portal', params: { computer: 'ws_1' } },
      { method: 'cloudAccount.cancelPlanChange', params: { computer: 'ws_1' } },
      { method: 'cloudAccount.renameComputer', params: { computer: 'ws_1', name: 'Research' } },
    ]);
  });
});
