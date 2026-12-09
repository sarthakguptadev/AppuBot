/**
 * Photon (photon.codes), the service behind a bot's iMessage channel, on its Beta API (2.0). AppuBot signs in to the
 * user's own Photon account as a public OAuth client (dynamic client registration, PKCE, no secret), so each user
 * stays on their own plan and the tokens stay on the computer that runs the bot. This is the slice of the API the
 * channel uses: the sign-in and its tokens, the bot's project, the shared iMessage line assigned to the user's own
 * number or Apple ID, messages, attachments and read marks. The event stream is `photonSocket.ts`.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** where Photon answers (tests point these at a stand-in) */
export interface PhotonOrigins { oauth: string; api: string }
export const PHOTON_ORIGINS: PhotonOrigins = { oauth: 'https://oauth.photon.codes', api: 'https://api.photon.codes' };
export const PHOTON_API_VERSION = '2026-07-01';
/** what the bot needs: its own project (made and found), its iMessage line, and its messages both ways */
export const PHOTON_SCOPES = 'offline_access organization:read organization:read_projects organization:create_project project:read project:write platforms:read platforms:write messages:read';

export interface PhotonTokens { access: string; refresh: string; expiresAt: number }

/** An HTTP answer that wasn't a success: its status and Photon's problem code (`SHARED_LINE_CAP_EXCEEDED`…). */
export class PhotonError extends Error {
  constructor(readonly status: number, readonly code: string | undefined, message: string) { super(message); this.name = 'PhotonError'; }
}

export function pkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

async function problem(res: Response): Promise<PhotonError> {
  const text = await res.text().catch(() => '');
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(text) as Record<string, unknown>; } catch { /* not JSON */ }
  const code = typeof body.code === 'string' ? body.code : typeof body.error === 'string' ? body.error : undefined;
  const said = [body.detail, body.title, body.error_description, body.message].find((v): v is string => typeof v === 'string' && !!v.trim());
  return new PhotonError(res.status, code, said ? said.slice(0, 300) : `Photon answered ${res.status}`);
}

/* ------------------------------------------------------------------ OAuth */

export class PhotonOAuth {
  constructor(private origins: PhotonOrigins = PHOTON_ORIGINS, private fetcher: typeof fetch = fetch) {}

  /** registers AppuBot as a public client coming back to `redirectUri` */
  async register(redirectUri: string): Promise<string> {
    const res = await this.fetcher(`${this.origins.oauth}/oauth2/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_name: 'AppuBot', client_uri: 'https://appu.bot', redirect_uris: [redirectUri] }),
    });
    if (!res.ok) throw await problem(res);
    const out = await res.json() as { client_id?: string };
    if (!out.client_id) throw new PhotonError(res.status, undefined, 'Photon gave no client id');
    return out.client_id;
  }

  authorizeUrl(p: { clientId: string; redirectUri: string; challenge: string; state: string }): string {
    const q = new URLSearchParams({
      response_type: 'code', client_id: p.clientId, redirect_uri: p.redirectUri, scope: PHOTON_SCOPES,
      state: p.state, code_challenge: p.challenge, code_challenge_method: 'S256',
    });
    return `${this.origins.oauth}/oauth2/auth?${q}`;
  }

  private async token(form: Record<string, string>): Promise<PhotonTokens> {
    const res = await this.fetcher(`${this.origins.oauth}/oauth2/token`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(),
    });
    if (!res.ok) throw await problem(res);
    const out = await res.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
    if (!out.access_token || !out.refresh_token) throw new PhotonError(res.status, undefined, 'Photon gave no tokens');
    return { access: out.access_token, refresh: out.refresh_token, expiresAt: Date.now() + Math.max(30, out.expires_in ?? 300) * 1000 };
  }

  exchange(p: { clientId: string; redirectUri: string; code: string; verifier: string }): Promise<PhotonTokens> {
    return this.token({ grant_type: 'authorization_code', client_id: p.clientId, code: p.code, redirect_uri: p.redirectUri, code_verifier: p.verifier });
  }

  refresh(clientId: string, refreshToken: string): Promise<PhotonTokens> {
    return this.token({ grant_type: 'refresh_token', client_id: clientId, refresh_token: refreshToken });
  }

  /** ends the whole connection (both tokens) */
  async revoke(clientId: string, token: string): Promise<void> {
    await this.fetcher(`${this.origins.oauth}/oauth2/revoke`, {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId, token }).toString(),
    });
  }
}

/**
 * One connection's tokens. The refresh token changes on every use, so a new one is saved (`save`) before its access
 * token is used, and one refresh at a time runs however many callers ask.
 */
export class PhotonAuth {
  private tokens: PhotonTokens | null = null;
  private refreshing: Promise<string> | null = null;

  constructor(readonly clientId: string, private refreshToken: string, private oauth: PhotonOAuth, private save: (refresh: string) => void, first?: PhotonTokens) {
    if (first) this.tokens = first;
  }

  get refreshValue(): string { return this.tokens?.refresh ?? this.refreshToken; }

  /** an access token good for at least another 30 seconds */
  async access(force = false): Promise<string> {
    if (!force && this.tokens && this.tokens.expiresAt - Date.now() > 30_000) return this.tokens.access;
    this.refreshing ??= (async () => {
      try {
        const next = await this.oauth.refresh(this.clientId, this.refreshValue);
        this.save(next.refresh);
        this.tokens = next;
        return next.access;
      } finally { this.refreshing = null; }
    })();
    return this.refreshing;
  }

  async revoke(): Promise<void> { await this.oauth.revoke(this.clientId, this.refreshValue).catch(() => undefined); }
}

/** the refresh token is no good any more: the user has to sign in again */
export const signedOut = (e: unknown): boolean => e instanceof PhotonError && (e.code === 'invalid_grant' || e.code === 'invalid_client' || e.code === 'access_denied' || (e.status === 401 && !e.code));

/* -------------------------------------------------------------------- API */

export interface PhotonProject { projectId: string; name: string; organizationId: string }
export interface PhotonAssignment { id: string; handle: string; assignedPhoneNumber: string; optIn?: { state: string }; releasedAt?: string }
export interface PhotonAttachment { id: string; contentType: string; filename?: string; sizeBytes: number }
/** what goes out: text, a file or voice note already uploaded, typing on or off */
export type PhotonSend =
  | { type: 'text'; format: 'plain'; text: string }
  | { type: 'attachment'; attachmentId: string }
  | { type: 'voice'; attachmentId: string }
  | { type: 'typing'; active: boolean };

export class PhotonApi {
  constructor(private auth: () => Promise<string>, private origins: PhotonOrigins = PHOTON_ORIGINS, private fetcher: typeof fetch = fetch) {}

  private async call<T>(method: string, path: string, opts: { body?: unknown; raw?: { data: Uint8Array; type: string }; idempotency?: string; query?: Record<string, string> } = {}): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${await this.auth()}`, 'photon-version': PHOTON_API_VERSION };
    if (opts.idempotency || (method !== 'GET' && method !== 'DELETE')) headers['idempotency-key'] = opts.idempotency ?? randomUUID();
    let body: BodyInit | undefined;
    if (opts.raw) { headers['content-type'] = opts.raw.type; body = opts.raw.data as unknown as BodyInit; }
    else if (opts.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(opts.body); }
    const q = opts.query ? `?${new URLSearchParams(opts.query)}` : '';
    const res = await this.fetcher(`${this.origins.api}${path}${q}`, { method, headers, body });
    if (!res.ok) throw await problem(res);
    if (res.status === 204) return undefined as T;
    return await res.json() as T;
  }

  async organization(): Promise<{ organizationId: string; name: string }> {
    return this.call('GET', '/v1/organizations/current');
  }

  /** the organization's projects named `name` (a search, then an exact match) */
  async findProjects(organizationId: string, name: string): Promise<PhotonProject[]> {
    const page = await this.call<{ projects?: PhotonProject[] }>('GET', `/v1/organizations/${encodeURIComponent(organizationId)}/projects`, { query: { query: name, pageSize: '50' } });
    return (page.projects ?? []).filter((p) => p.name === name);
  }

  createProject(organizationId: string, name: string, idempotency: string): Promise<PhotonProject> {
    return this.call('POST', `/v1/organizations/${encodeURIComponent(organizationId)}/projects`, { body: { name }, idempotency });
  }

  async assignments(projectId: string): Promise<PhotonAssignment[]> {
    const page = await this.call<{ assignments?: PhotonAssignment[] }>('GET', `/v1/projects/${encodeURIComponent(projectId)}/platforms/imessage/assignments`);
    return (page.assignments ?? []).filter((a) => !a.releasedAt);
  }

  assign(projectId: string, handle: string, idempotency: string): Promise<PhotonAssignment> {
    return this.call('POST', `/v1/projects/${encodeURIComponent(projectId)}/platforms/imessage/assignments`, { body: { handle }, idempotency });
  }

  async release(projectId: string, assignmentId: string): Promise<void> {
    await this.call('DELETE', `/v1/projects/${encodeURIComponent(projectId)}/platforms/imessage/assignments/${encodeURIComponent(assignmentId)}`);
  }

  send(projectId: string, p: { spaceId: string; senderId: string; parentMessageId?: string; content: PhotonSend }, idempotency?: string): Promise<{ id: string; status?: string }> {
    return this.call('POST', `/v1/projects/${encodeURIComponent(projectId)}/messages`, { body: p, ...(idempotency ? { idempotency } : {}) });
  }

  async markRead(projectId: string, spaceId: string, actorId?: string): Promise<void> {
    await this.call('POST', `/v1/projects/${encodeURIComponent(projectId)}/spaces/${encodeURIComponent(spaceId)}/read`, actorId ? { query: { actorId } } : {});
  }

  /** a file as Photon takes it: a multipart/related body of its description (JSON) and then its bytes */
  async upload(projectId: string, file: { data: Uint8Array; type: string; name: string }): Promise<PhotonAttachment> {
    const boundary = `appubot-${randomBytes(12).toString('hex')}`;
    const head = Buffer.from(`--${boundary}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify({ contentType: file.type, filename: file.name, sizeBytes: file.data.byteLength })}\r\n--${boundary}\r\nContent-Type: ${file.type}\r\n\r\n`);
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const data = new Uint8Array(Buffer.concat([head, file.data, tail]));
    return this.call('POST', `/v1/projects/${encodeURIComponent(projectId)}/attachments`, { raw: { data, type: `multipart/related; boundary=${boundary}` } });
  }

  attachment(projectId: string, attachmentId: string): Promise<PhotonAttachment> {
    return this.call('GET', `/v1/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(attachmentId)}`);
  }

  async download(projectId: string, attachmentId: string): Promise<Uint8Array> {
    const res = await this.fetcher(`${this.origins.api}/v1/projects/${encodeURIComponent(projectId)}/attachments/${encodeURIComponent(attachmentId)}/content`, {
      headers: { authorization: `Bearer ${await this.auth()}`, 'photon-version': PHOTON_API_VERSION },
    });
    if (!res.ok) throw await problem(res);
    return new Uint8Array(await res.arrayBuffer());
  }
}
