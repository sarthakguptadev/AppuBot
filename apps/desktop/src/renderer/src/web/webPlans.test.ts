/**
 * The person's own AI plans in the web app: the page asks `/v1/plans` itself with its own session (webCore.ts), and
 * Settings › Agents › Add offers them in a tab, for a brain account reached as a gateway.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const g = globalThis as { window?: unknown; location?: unknown; document?: unknown };
g.location ??= { search: '', hash: '', pathname: '/', origin: 'https://web.test' };
g.window ??= { addEventListener() {}, removeEventListener() {}, location: g.location };
g.document ??= { visibilityState: 'visible', documentElement: { lang: '', dir: '' }, hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const { createWebCore } = await import('./webCore');

const signIn = { id: 'psi_1', plan: 'claude', state: 'waiting', url: 'https://claude.ai/oauth/authorize', code: null, codeBack: true, expiresAt: null, message: null, startedAt: 1 };
const core = () => Object.assign(createWebCore(), { view: { signedIn: true, paired: false, brain: true, brainWire: true, account: { id: 'a' } } });
const answers = (of: (path: string) => { status?: number; body: unknown }) => {
  const asked: { method: string; path: string; headers: Headers; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const path = new URL(input).pathname;
    asked.push({ method: init.method ?? 'GET', path, headers: new Headers(init.headers), body: init.body ? JSON.parse(String(init.body)) : undefined });
    const r = of(path);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
  return asked;
};

afterEach(() => { vi.unstubAllGlobals(); });

describe('the AI plans in the web app', () => {
  it('are read, signed in to with the code sent back, and disconnected, with the page’s own session', async () => {
    const asked = answers((p) => ({ body: p.endsWith('/v1/plans') ? { plans: [{ plan: 'claude', signIn: 'device', available: true, connection: null }], signIn: null } : p.endsWith('/sign-in') ? { signIn, connection: null } : p.endsWith('/disconnect') ? { ok: true } : signIn }));
    const c = core();
    expect((await c.call('brain.plans', {})).plans.map((p) => p.plan)).toEqual(['claude']);
    expect((await c.call('brain.planSignIn', { plan: 'claude' })).signIn).toMatchObject({ id: 'psi_1', codeBack: true });
    await c.call('brain.planSignInGet', { id: 'psi_1' });
    await c.call('brain.planSignInCode', { id: 'psi_1', code: 'abc#def' });
    await c.call('brain.planSignInCancel', { id: 'psi_1' });
    await c.call('brain.planDisconnect', { plan: 'claude' });
    expect(asked.map((a) => `${a.method} ${a.path.slice(a.path.indexOf('/v1/'))}`)).toEqual([
      'GET /v1/plans', 'POST /v1/plans/claude/sign-in', 'GET /v1/plans/sign-in/psi_1', 'POST /v1/plans/sign-in/psi_1/code', 'POST /v1/plans/sign-in/psi_1/cancel', 'POST /v1/plans/claude/disconnect',
    ]);
    expect(asked[3]!.body).toEqual({ code: 'abc#def' });
    // the cookie is the session: the app's header goes along, a bearer never
    expect(asked.every((a) => a.headers.get('x-appubot-web') === '1' && !a.headers.has('authorization'))).toBe(true);
  });

  it('a refusal keeps its code, so one that needs a plan opens the plans', async () => {
    answers(() => ({ status: 403, body: { error: { code: 'plan_required', message: 'AI plans come with a paid plan.' } } }));
    await expect(core().call('brain.planSignIn', { plan: 'claude' })).rejects.toMatchObject({ code: 'plan_required', message: 'AI plans come with a paid plan.' });
  });
});
