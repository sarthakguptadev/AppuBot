/**
 * Setting up a bot's iMessage line in the user's own Photon account, from one click: the sign-in (in a browser,
 * public OAuth client, PKCE), then the bot's own project ("AppuBot · <bot>", found again if it's there), then the
 * shared line assigned to the user's own number or Apple ID. Photon allows one line per handle per project, so each
 * bot has a project and a number of its own. What it keeps sits in the channel's tokens in messengers.json
 * (owner-only, never on the wire): the client, its return address, the refresh token, the organization and project,
 * the assignment, the user's handle, the bot's number and the event cursor; on a cloud computer also its doorbell
 * (`ensureDoorbell`).
 */
import { randomBytes } from 'node:crypto';
import { IMESSAGE_SIGNED_IN_LINK, IMESSAGE_SIGNED_IN_PATH } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import type { StoredMessenger } from '../store';
import { errMsg, RpcError } from '../util';
import { t } from '../i18n';
import { PHOTON_ORIGINS, PhotonApi, PhotonAuth, PhotonError, PhotonOAuth, pkce, signedOut, verifyWebhook, type PhotonOrigins } from './photon';
import { normalHandle, type ImessageOptions } from './imessageClient';

const SIGN_IN_TIMEOUT_MS = 10 * 60_000;
/** waits while a new project's free plan is still being set up */
const PROVISION_WAIT_MS = [1_000, 2_000, 4_000, 8_000, 15_000];
/** what rings the doorbell: a message to the line (typing, reads and the rest wait for the event stream) */
const DOORBELL_EVENTS = ['message.received'];

/** an iPhone number (E.164 once its spaces and dashes go) or an Apple ID email */
export function validHandle(typed: string): string | null {
  const s = typed.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return s.toLowerCase();
  const n = normalHandle(s);
  return /^\+[1-9]\d{6,14}$/.test(n) && /^[+\d\s().-]+$/.test(s) ? n : null;
}

/** a device's own return address: the desktop app's link, Expo's while developing, or a web app's page */
export function isImessageReturn(uri: string): boolean {
  if (uri.replace(/^appubot-dev:/, 'appubot:') === IMESSAGE_SIGNED_IN_LINK || /^exps?:\/\/[^\s<>"']+$/i.test(uri)) return true;
  let u: URL;
  try { u = new URL(uri); } catch { return false; }
  if (u.username || u.password || u.hash || u.search || !u.pathname.endsWith(IMESSAGE_SIGNED_IN_PATH)) return false;
  return u.protocol === 'https:' || (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'));
}

interface SignIn { id: string; state: string; verifier: string; clientId: string; redirectUri: string; timer: ReturnType<typeof setTimeout> }

export interface SetupStore {
  get(id: string): StoredMessenger | undefined;
  /** a change the window sees (status, error, face) */
  save(id: string, patch: Partial<StoredMessenger>): void;
}

export class ImessageSetup {
  readonly origins: PhotonOrigins;
  private oauth: PhotonOAuth;
  private fetcher: typeof fetch;
  private signIns = new Map<string, SignIn>();
  private auths = new Map<string, PhotonAuth>();
  /** clients registered this run, by return address (a sign-in not finished yet has none kept on disk) */
  private clients = new Map<string, string>();
  /** retries wait this long (tests make them short) */
  provisionWaits = PROVISION_WAIT_MS;

  constructor(private ctx: CoreCtx, private store: SetupStore) {
    this.origins = ctx.deps.photon ?? PHOTON_ORIGINS;
    this.fetcher = ctx.deps.fetch ?? fetch;
    this.oauth = new PhotonOAuth(this.origins, this.fetcher);
  }

  private tokens(id: string): Record<string, string> { return { ...this.store.get(id)?.tokens }; }

  /** writes the tokens alone: nothing the window shows changes, so no event */
  private setTokens(id: string, patch: Record<string, string | undefined>): void {
    this.ctx.store.messengers.update((l) => l.map((m) => {
      if (m.id !== id) return m;
      const tokens = { ...m.tokens };
      for (const [k, v] of Object.entries(patch)) { if (v === undefined) delete tokens[k]; else tokens[k] = v; }
      return { ...m, tokens };
    }));
  }

  signedIn(m: StoredMessenger): boolean { return !!(m.tokens?.refresh && m.tokens.project && m.tokens.assignment); }
  awaitingHandle(m: StoredMessenger): boolean { return !!(m.tokens?.refresh && m.tokens.project && !m.tokens.assignment); }

  /** the connection's tokens, one refresher per channel */
  auth(id: string): PhotonAuth | null {
    const tk = this.tokens(id);
    if (!tk.client || !tk.refresh) return null;
    const known = this.auths.get(id);
    if (known && known.clientId === tk.client) return known;
    const auth = new PhotonAuth(tk.client, tk.refresh, this.oauth, (refresh) => this.setTokens(id, { refresh }));
    this.auths.set(id, auth);
    return auth;
  }

  private api(auth: PhotonAuth): PhotonApi { return new PhotonApi(() => auth.access(), this.origins, this.fetcher); }

  /** what the channel's client is made with */
  transportOptions(id: string): ImessageOptions | undefined {
    const auth = this.auth(id);
    const tk = this.tokens(id);
    if (!auth || !tk.project || !tk.owner || !tk.line) return undefined;
    return {
      auth, api: this.api(auth), origin: this.origins.api, projectId: tk.project, owner: tk.owner, line: tk.line,
      cursor: () => Number(this.tokens(id).cursor ?? 0) || 0,
      saveCursor: (seq) => this.setTokens(id, { cursor: String(seq) }),
    };
  }

  /* ------------------------------------------------------------- sign-in */

  /** The page to open for the sign-in, coming back to `redirectUri`; remembered until it does (or ten minutes pass). */
  async begin(id: string, redirectUri: string): Promise<string> {
    const clientId = await this.clientFor(id, redirectUri);
    for (const [state, s] of this.signIns) if (s.id === id) { clearTimeout(s.timer); this.signIns.delete(state); }
    const { verifier, challenge } = pkce();
    const state = randomBytes(16).toString('hex');
    const timer = setTimeout(() => this.signIns.delete(state), SIGN_IN_TIMEOUT_MS);
    timer.unref?.();
    this.signIns.set(state, { id, state, verifier, clientId, redirectUri, timer });
    return this.oauth.authorizeUrl({ clientId, redirectUri, challenge, state });
  }

  /** the client for this return address: the channel's own, another iMessage channel's, or a new one */
  private async clientFor(id: string, redirectUri: string): Promise<string> {
    const mine = this.tokens(id);
    if (mine.client && mine.redirect === redirectUri) return mine.client;
    const other = this.ctx.store.messengers.get().find((m) => m.kind === 'imessage' && m.tokens?.redirect === redirectUri && m.tokens.client);
    if (other?.tokens?.client) return other.tokens.client;
    const known = this.clients.get(redirectUri);
    if (known) return known;
    try {
      const clientId = await this.oauth.register(redirectUri);
      this.clients.set(redirectUri, clientId);
      return clientId;
    } catch (e) { throw new RpcError('unavailable', t('messengers.imessage.unreachable', { error: errMsg(e) })); }
  }

  /** whose sign-in a return is for (null: none of ours) */
  owns(state: string | undefined): string | null { return (state && this.signIns.get(state)?.id) || null; }

  /**
   * The browser came back: the code for tokens, then the bot's project. Whether it worked, and the channel it was for.
   * A sign-in again on a channel already set up keeps its project and line when it's the same organization.
   */
  async finish(q: { code?: string; state?: string; error?: string }, botName: (id: string) => string): Promise<{ ok: boolean; id?: string }> {
    const s = q.state ? this.signIns.get(q.state) : undefined;
    if (!s) return { ok: false };
    clearTimeout(s.timer);
    this.signIns.delete(s.state);
    if (q.error || !q.code) {
      if (q.error !== 'access_denied') this.store.save(s.id, { error: t('messengers.imessage.signInFailed', { error: q.error ?? '?' }) });
      return { ok: false, id: s.id };
    }
    try {
      const first = await this.oauth.exchange({ clientId: s.clientId, redirectUri: s.redirectUri, code: q.code, verifier: s.verifier });
      const before = this.tokens(s.id);
      const old = this.auths.get(s.id);
      this.auths.delete(s.id);
      this.setTokens(s.id, { client: s.clientId, redirect: s.redirectUri, refresh: first.refresh });
      const auth = new PhotonAuth(s.clientId, first.refresh, this.oauth, (refresh) => this.setTokens(s.id, { refresh }), first);
      this.auths.set(s.id, auth);
      // the connection this one replaces ends
      if (old && before.refresh && before.refresh !== first.refresh) void old.revoke();
      const api = this.api(auth);
      const org = await api.organization();
      const sameOrg = before.org === org.organizationId;
      if (!sameOrg) this.setTokens(s.id, { org: org.organizationId, project: undefined, assignment: undefined, owner: undefined, line: undefined, cursor: undefined, hook: undefined, hookUrl: undefined, hookSecret: undefined });
      if (!sameOrg || !before.project) await this.ensureProject(s.id, api, org.organizationId, botName(s.id));
      // a line already assigned in that project (set up before, from here or the dashboard) is the bot's
      if (!this.tokens(s.id).assignment) {
        const lines = await api.assignments(this.tokens(s.id).project!);
        if (lines.length === 1) {
          const a = lines[0]!;
          this.setTokens(s.id, { assignment: a.id, owner: a.handle, line: a.assignedPhoneNumber, cursor: '0' });
        }
      }
      this.store.save(s.id, { error: undefined });
      return { ok: true, id: s.id };
    } catch (e) {
      this.ctx.log.warn('imessage: the Photon sign-in did not finish', errMsg(e));
      this.store.save(s.id, { error: this.words(e) });
      return { ok: false, id: s.id };
    }
  }

  /**
   * The bot's own project, made once for this connection (the same key answers with the same project). Never one found
   * by its name: a copy of the bot on another computer has the same name, and taking its project took its line, so
   * both computers answered the same chats.
   */
  private async ensureProject(id: string, api: PhotonApi, org: string, name: string): Promise<void> {
    const project = await api.createProject(org, name, `appubot-project-${id}-${org}`);
    this.setTokens(id, { project: project.projectId });
  }

  /* -------------------------------------------------------------- the line */

  /** The line, assigned to the user's own number or Apple ID; Photon may still be setting up a new project's plan. */
  async assign(id: string, typed: string): Promise<void> {
    const handle = validHandle(typed);
    if (!handle) throw new RpcError('invalid_params', t('messengers.imessage.badHandle'));
    const auth = this.auth(id);
    const tk = this.tokens(id);
    if (!auth || !tk.project) throw new RpcError('invalid_params', t('messengers.imessage.signInFirst'));
    const api = this.api(auth);
    for (let i = 0; ; i++) {
      try {
        const a = await api.assign(tk.project, handle, `appubot-line-${id}-${handle}`);
        this.setTokens(id, { assignment: a.id, owner: a.handle || handle, line: a.assignedPhoneNumber, cursor: '0' });
        return;
      } catch (e) {
        if (e instanceof PhotonError && e.code === 'ASSIGNMENT_EXISTS') {
          const a = (await api.assignments(tk.project)).find((x) => normalHandle(x.handle) === handle);
          if (a) { this.setTokens(id, { assignment: a.id, owner: a.handle, line: a.assignedPhoneNumber, cursor: '0' }); return; }
        }
        const pending = e instanceof PhotonError && (e.code === 'BILLING_ENTITLEMENTS_PENDING' || e.code === 'PROJECT_INITIALIZING' || e.code === 'IDEMPOTENCY_REQUEST_IN_PROGRESS');
        const wait = this.provisionWaits[i];
        if (!pending || wait === undefined) throw new RpcError('photon', this.words(e));
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  /* ------------------------------------------------------------ doorbell */

  /**
   * A cloud computer sleeps when idle and wakes on a request to its public address, but the event stream is a
   * connection it makes itself, so a message to a sleeping computer's line waited until something else woke it. The
   * doorbell is a Photon webhook to `url` (the computer's public address): each message rings it, which wakes the
   * computer, and the stream, opened again from its cursor, brings the message itself. Made once and checked on each
   * connect: a destination Photon turned off (deliveries failed while the computer was stopped) is turned on again,
   * one at an old address is replaced.
   */
  async ensureDoorbell(id: string, url: string): Promise<void> {
    const auth = this.auth(id);
    const tk = this.tokens(id);
    if (!auth || !tk.project) return;
    const api = this.api(auth);
    const all = await api.destinations(tk.project);
    const mine = all.find((d) => d.destinationId === tk.hook);
    if (mine && mine.url === url && tk.hookSecret) {
      if (mine.status !== 'enabled') await api.updateDestination(tk.project, mine.destinationId, { status: 'enabled' });
      return;
    }
    // ours from before (another address, a lost secret, a create whose answer never came): gone, then one made afresh
    for (const d of all) if (d.destinationId === tk.hook || d.url === url) await api.deleteDestination(tk.project, d.destinationId).catch(() => undefined);
    const made = await api.createDestination(tk.project, { url, name: 'AppuBot', events: DOORBELL_EVENTS });
    if (!made.signingSecret) throw new Error('Photon gave no signing secret');
    this.setTokens(id, { hook: made.destination.destinationId, hookUrl: url, hookSecret: made.signingSecret });
  }

  /** whether a delivery to the doorbell is Photon's own, signed with this channel's secret */
  doorbellRang(id: string, headers: { id?: string; timestamp?: string; signature?: string }, body: string): boolean {
    const secret = this.tokens(id).hookSecret;
    return !!secret && verifyWebhook(secret, headers, body);
  }


  /** Disconnecting: the line goes back (one of the plan's 25 free again) and the sign-in ends. The project stays. */
  async remove(id: string): Promise<void> {
    for (const [state, s] of this.signIns) if (s.id === id) { clearTimeout(s.timer); this.signIns.delete(state); }
    const auth = this.auth(id);
    const tk = this.tokens(id);
    this.auths.delete(id);
    if (!auth) return;
    if (tk.project && tk.hook) await this.api(auth).deleteDestination(tk.project, tk.hook).catch((e) => this.ctx.log.warn('imessage: could not remove the doorbell', errMsg(e)));
    if (tk.project && tk.assignment) await this.api(auth).release(tk.project, tk.assignment).catch((e) => this.ctx.log.warn('imessage: could not give the line back', errMsg(e)));
    await auth.revoke();
  }

  /** what went wrong, for the person */
  words(e: unknown): string {
    if (signedOut(e)) return t('messengers.imessage.signedOut');
    if (e instanceof PhotonError) {
      if (e.code === 'INSUFFICIENT_SCOPE' || (e.status === 403 && /project/i.test(e.message))) return t('messengers.imessage.allProjects');
      if (e.code === 'SHARED_LINE_CAP_EXCEEDED') return t('messengers.imessage.full');
      if (e.code === 'SHARED_LINE_POOL_EXHAUSTED') return t('messengers.imessage.noLines');
      if (e.code === 'VALIDATION_FAILED') return t('messengers.imessage.badHandle');
    }
    if (e instanceof RpcError) return e.message;
    return t('messengers.imessage.failed', { error: errMsg(e) });
  }
}
