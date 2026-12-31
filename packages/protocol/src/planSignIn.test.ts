import { describe, expect, it } from 'vitest';
import { PLANS_ROUTES, PlanSignInCodeSchema, PlanSignInSchema, PlansViewSchema } from './planSignIn';

describe('plan sign-ins', () => {
  it('reads a list with a sign-in waiting on its code', () => {
    const view = PlansViewSchema.parse({
      plans: [
        { plan: 'chatgpt', signIn: 'device', available: true, connection: { plan: 'chatgpt', state: 'connected', account: 's***@example.com', tier: 'ChatGPT Plus', connectedAt: 1, lastUsedAt: null } },
        { plan: 'claude', signIn: 'device', available: false, connection: null },
      ],
      signIn: { id: 'psi_1', plan: 'grok', state: 'waiting', url: 'https://accounts.x.ai/device', code: 'ABCD-1234', expiresAt: 2, message: null, startedAt: 1 },
    });
    expect(view.plans[0]!.connection?.state).toBe('connected');
    expect(view.signIn?.code).toBe('ABCD-1234');
  });

  it('reads a sign-in whose code comes back from the maker\'s page, and that code', () => {
    const waiting = { id: 'psi_2', plan: 'claude', state: 'waiting', url: 'https://claude.ai/oauth/authorize', code: null, codeBack: true, expiresAt: null, message: null, startedAt: 1 };
    expect(PlanSignInSchema.parse(waiting).codeBack).toBe(true);
    expect(PlanSignInSchema.parse({ ...waiting, codeBack: undefined }).codeBack).toBeUndefined();
    expect(PlanSignInCodeSchema.parse({ code: ' abc#def\n' })).toEqual({ code: 'abc#def' });
    expect(PlanSignInCodeSchema.safeParse({ code: ' ' }).success).toBe(false);
  });

  it('leaves a plan it does not know yet out of the list, and keeps the rest', () => {
    const option = (plan: string) => ({ plan, signIn: 'device', available: true, connection: null });
    expect(PlansViewSchema.parse({ plans: [option('cursor'), option('gemini'), option('grok')], signIn: null }).plans.map((p) => p.plan)).toEqual(['cursor', 'grok']);
  });

  it('refuses a plan it does not know', () => {
    expect(PlanSignInSchema.safeParse({ id: 'x', plan: 'gemini', state: 'waiting', url: null, code: null, expiresAt: null, message: null, startedAt: 1 }).success).toBe(false);
  });

  it('lists every route under the prefix once', () => {
    const keys = Object.values(PLANS_ROUTES).map((r) => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
