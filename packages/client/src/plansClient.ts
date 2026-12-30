/**
 * A person's own AI plans on AppuBot's cloud computers (protocol `planSignIn.ts`), the same on the desktop and the
 * phone: the plans and their connections, a sign-in (a link and a code, entered there or sent back here) followed until it ends, and
 * a disconnect. Plain `fetch`; every route answers 404 while the backend's switch is off.
 */
import {
  CLOUD_API_URL, PLAN_SIGN_IN_ENDED, PLANS_API_PREFIX, PlanSignInSchema, PlanSignInStartedSchema, PlansViewSchema,
  type PlanId, type PlanSignIn, type PlanSignInStarted, type PlansView,
} from '@appubot/protocol';
import { z } from 'zod';

export class PlansApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
    this.name = 'PlansApiError';
  }
}

export interface PlansClientOptions {
  /** the backend's origin (`CLOUD_API_URL` by default) */
  baseUrl?: string;
  /** the session token (a function: read at each call) */
  token: string | (() => string | null);
  fetch?: typeof fetch;
}

const OkSchema = z.object({ ok: z.literal(true) });

export class PlansClient {
  private baseUrl: string;
  private tokenOf: () => string | null;
  private fetchFn: typeof fetch;

  constructor(opts: PlansClientOptions) {
    this.baseUrl = (opts.baseUrl ?? CLOUD_API_URL).replace(/\/$/, '');
    const t = opts.token;
    this.tokenOf = typeof t === 'function' ? t : () => t;
    this.fetchFn = opts.fetch ?? ((input, init) => fetch(input, init));
  }

  private async call<T>(method: string, path: string, schema: z.ZodType<T>, body?: unknown): Promise<T> {
    const token = this.tokenOf();
    if (!token) throw new PlansApiError('unauthorized', 'Not signed in.', 401);
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${PLANS_API_PREFIX}${path}`, {
        method,
        headers: { accept: 'application/json', authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) {
      throw new PlansApiError('network', 'Couldn’t reach AppuBot. Check your connection and try again.', 0);
    }
    const text = await res.text().catch(() => '');
    let json: unknown = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string } } | null)?.error;
      throw new PlansApiError(err?.code ?? (res.status === 404 ? 'not_found' : `http_${res.status}`), err?.message ?? 'AppuBot isn’t answering right now. Try again in a moment.', res.status);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) throw new PlansApiError('bad_answer', 'This app couldn’t read AppuBot’s answer. Update AppuBot and try again.', res.status);
    return parsed.data;
  }

  /** every plan, its connection, and the sign-in in progress */
  list(): Promise<PlansView> { return this.call('GET', '', PlansViewSchema); }
  /** starts a sign-in, to follow with `signInGet` */
  signIn(plan: PlanId): Promise<PlanSignInStarted> { return this.call('POST', `/${plan}/sign-in`, PlanSignInStartedSchema, {}); }
  /** a sign-in as it is now (asking also moves a waiting one on) */
  signInGet(id: string): Promise<PlanSignIn> { return this.call('GET', `/sign-in/${encodeURIComponent(id)}`, PlanSignInSchema); }
  /** the code the maker's page showed, sent back (`PlanSignIn.codeBack`) */
  signInCode(id: string, code: string): Promise<PlanSignIn> { return this.call('POST', `/sign-in/${encodeURIComponent(id)}/code`, PlanSignInSchema, { code }); }
  signInCancel(id: string): Promise<PlanSignIn> { return this.call('POST', `/sign-in/${encodeURIComponent(id)}/cancel`, PlanSignInSchema); }
  disconnect(plan: PlanId): Promise<{ ok: true }> { return this.call('POST', `/${plan}/disconnect`, OkSchema); }
}

/** Whether a sign-in has ended (done, failed, expired or cancelled). */
export const planSignInEnded = (s: PlanSignIn): boolean => PLAN_SIGN_IN_ENDED.includes(s.state);
