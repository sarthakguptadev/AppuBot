/**
 * A person's own AI plans on AppuBot's cloud computers: their ChatGPT, Claude, GitHub Copilot, Grok or Cursor plan, signed
 * in once from any app, then used by that maker's own agent (Codex, Claude Code, Copilot CLI, Grok, Cursor CLI) on the computer a
 * task runs on. The login is kept encrypted on the backend and handed to one task at a time.
 *
 * A sign-in is a link the person opens on any device to sign in with the maker, and (Cursor's aside) a one-time code. ChatGPT, Copilot
 * and Grok give the code here, to enter on the maker's page (`code`); Claude's page shows it, and it is sent back here
 * (`codeBack`, `signInCode`). The app polls `signInGet` until the sign-in ends.
 *
 * A connection the maker stops accepting (signed out, revoked, the plan ended) turns `reconnect`: the person signs in
 * again from the same row. Off until launch: every route answers 404 while the backend's switch is off.
 */
import { z } from 'zod';

export const PLANS_API_PREFIX = '/v1/plans';

/** the refusal of what the account's plan doesn't have (an AI plan, an agent that runs on the included computer, Claude on AppuBot AI, on Free), over REST and the wire: the app shows the plans */
export const PLAN_REQUIRED = 'plan_required';

export const PlanId = z.enum(['chatgpt', 'claude', 'copilot', 'grok', 'cursor']);
export type PlanId = z.infer<typeof PlanId>;

/** how a plan signs in: a link and a code, on any device */
export const PlanSignInKind = z.enum(['device']);
export type PlanSignInKind = z.infer<typeof PlanSignInKind>;

/** `reconnect`: the maker stopped taking the login; tasks can't use it until the person signs in again */
export const PlanConnectionState = z.enum(['connected', 'reconnect']);
export type PlanConnectionState = z.infer<typeof PlanConnectionState>;

export const PlanConnectionSchema = z.object({
  plan: PlanId,
  state: PlanConnectionState,
  /** the maker's account, masked (`s***@example.com`, `@octocat`), when the login says */
  account: z.string().max(200).nullable(),
  /** the plan's tier when the login says (`ChatGPT Plus`) */
  tier: z.string().max(80).nullable(),
  connectedAt: z.number().int(),
  lastUsedAt: z.number().int().nullable(),
});
export type PlanConnection = z.infer<typeof PlanConnectionSchema>;

/** `starting` → `waiting` (the person acts on `url` and `code`) → `done`, `failed`, `expired` or `cancelled` */
export const PlanSignInState = z.enum(['starting', 'waiting', 'done', 'failed', 'expired', 'cancelled']);
export type PlanSignInState = z.infer<typeof PlanSignInState>;
export const PLAN_SIGN_IN_ENDED: readonly PlanSignInState[] = ['done', 'failed', 'expired', 'cancelled'];

export const PlanSignInSchema = z.object({
  id: z.string().min(1).max(64),
  plan: PlanId,
  state: PlanSignInState,
  /** the maker's page to open, on any device */
  url: z.string().max(2000).nullable(),
  /** the one-time code to enter there */
  code: z.string().max(64).nullable(),
  /** the maker's page shows a code of its own, to send back with `signInCode`; gone while one is being checked */
  codeBack: z.literal(true).optional(),
  /** when the code stops working */
  expiresAt: z.number().int().nullable(),
  /** why it failed, or why the code sent back wasn't taken (still `waiting`), in one short line */
  message: z.string().max(300).nullable(),
  startedAt: z.number().int(),
});
export type PlanSignIn = z.infer<typeof PlanSignInSchema>;

export const PlanOptionSchema = z.object({
  plan: PlanId,
  signIn: PlanSignInKind,
  /** false while the backend has this plan switched off for new sign-ins and tasks */
  available: z.boolean(),
  /** the account's plan doesn't have it (Free): shown as locked, and a tap shows the plans; one connected before can still be disconnected */
  locked: z.literal(true).optional(),
  connection: PlanConnectionSchema.nullable(),
});
export type PlanOption = z.infer<typeof PlanOptionSchema>;

/** `GET /v1/plans` */
export const PlansViewSchema = z.object({
  /** a plan this app doesn't know yet is left out */
  plans: z.array(z.unknown()).transform((l) => l.flatMap((p) => { const r = PlanOptionSchema.safeParse(p); return r.success ? [r.data] : []; })),
  /** the account's sign-in in progress, if any (one at a time) */
  signIn: PlanSignInSchema.nullable(),
});
export type PlansView = z.infer<typeof PlansViewSchema>;

/** `POST /v1/plans/sign-in/:id/code`: the code the maker's page showed (`codeBack`) */
export const PlanSignInCodeSchema = z.object({ code: z.string().trim().min(1).max(1000) });
export type PlanSignInCode = z.infer<typeof PlanSignInCodeSchema>;

/** why what was pasted isn't the code: only part of it, a link instead, or more than it */
export type PastedWrong = 'part' | 'link' | 'more';
/**
 * The code a maker's page showed (`codeBack`), out of what a person pasted: a phone's copy brings spaces, line breaks or
 * quotes along, or the page's whole address. Null while there is nothing. The backend and every app read it with this.
 */
export function readPastedCode(pasted: string): { code: string } | { wrong: PastedWrong } | null {
  const text = pasted.replace(/[\s\u200b-\u200d\u2060\ufeff"'`]/g, '');
  if (!text) return null;
  const code = text.match(/(?:^|[?&])code=([^&#]+)/)?.[1];
  const state = text.match(/[?&]state=([^&#]+)/)?.[1];
  // the sign-in's own link has `code=true`
  const found = code && code !== 'true' ? code : undefined;
  if (/^https?:\/\//i.test(text) && !found) return { wrong: 'link' };
  const whole = found && state ? `${found}#${state}` : text;
  if (/^[^\s#]{4,}#[^\s#]{4,}$/.test(whole)) return { code: whole };
  return { wrong: whole.split('#').filter(Boolean).length > 2 ? 'more' : 'part' };
}

/** what `POST /v1/plans/:plan/sign-in` answers: the sign-in to follow (`connection` stays null; released apps read it) */
export const PlanSignInStartedSchema = z.object({ signIn: PlanSignInSchema.nullable(), connection: PlanConnectionSchema.nullable() });
export type PlanSignInStarted = z.infer<typeof PlanSignInStartedSchema>;

/** routes under `PLANS_API_PREFIX`, all signed in */
export const PLANS_ROUTES = {
  /** `PlansViewSchema` */
  list: { method: 'GET', path: '' },
  /** `PlanSignInStartedSchema` */
  signInStart: { method: 'POST', path: '/:plan/sign-in' },
  /** `PlanSignInSchema` (asking also moves a waiting sign-in on) */
  signInGet: { method: 'GET', path: '/sign-in/:id' },
  /** `PlanSignInCodeSchema` in, `PlanSignInSchema` out; a code that isn't whole is refused (`invalid_request`) */
  signInCode: { method: 'POST', path: '/sign-in/:id/code' },
  /** `PlanSignInSchema` */
  signInCancel: { method: 'POST', path: '/sign-in/:id/cancel' },
  /** the login is deleted; `{ ok: true }` */
  disconnect: { method: 'POST', path: '/:plan/disconnect' },
} as const;
