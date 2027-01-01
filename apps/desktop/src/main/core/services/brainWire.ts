/**
 * The account's brain as a gateway (`/v1/brain/gw` on the backend, client `brainSocket.ts`): the computer's own wire
 * protocol, answered by the brain. This core holds the session, so it is what may ask for the socket's ticket and
 * fetch the gateway's files; the window opens the socket itself (`features/brain/brainWire.ts`) and gets both from here
 * through main (`electron/brainWire.ts`).
 *
 * Whether the gateway answers for this account is asked of `/v1/brain/gw/api/health` (404 while the backend's
 * `brain.wire` is off, 403 while the account's brain is), at most every CHECK_EVERY_MS and again when the account's
 * brain is seen on; a failure to ask keeps what was known.
 */
import { brainGatewayBase, brainGatewaySocketUrl, brainPathFor } from '@appubot/client';
import { safeGatewayPath } from '@appubot/protocol';
import { RpcError, errMsg } from '../util';

/** how long an answer from the gateway's health holds */
export const CHECK_EVERY_MS = 10 * 60_000;
/** what a fetch through here may carry back (a picture, a clip, a document the window shows) */
export const WIRE_FETCH_MAX = 64 * 1024 * 1024;
const TIMEOUT_MS = 15_000;
const RETRY_MS = 60_000;
/** the file of everything is made while the app waits */
const EXPORT_PATH = '/export';
const EXPORT_TIMEOUT_MS = 11 * 60_000;
/** a whole bot on its way up, on a slow line too */
const BUNDLE_PATH = '/api/files?bundle=1';
const BUNDLE_TIMEOUT_MS = 30 * 60_000;

export interface BrainWireDeps {
  baseUrl: string;
  /** the session token, null signed out */
  token(): string | null;
  fetch?: typeof fetch;
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; debug(...a: unknown[]): void };
}

export interface BrainWireTicket { url: string; expiresAt: number }
/** `account`: a shared plan's or team's brain, by its id; absent, the person's own */
export interface BrainWireFetch { account?: string; method?: 'GET' | 'POST'; body?: Uint8Array; type?: string; range?: string }
export interface BrainWireResponse { status: number; type: string; bytes: Uint8Array }

/** the gateway's own HTTP paths the window may reach through this core */
export function wirePathOk(path: string, method: 'GET' | 'POST'): boolean {
  const safe = safeGatewayPath(path);
  if (!safe) return false;
  const bare = safe.replace(/[?#].*$/, '');
  if (method === 'POST') return bare === '/api/files' || bare === EXPORT_PATH || /^\/files\/[^/]+\/small$/.test(bare);
  return /^\/(files|pages|dashboard-pages)\/[^/]+$/.test(bare) || bare === '/api/health';
}

export class BrainWire {
  private known: boolean | undefined;
  private checkedAt = 0;
  private checking: Promise<boolean | undefined> | null = null;
  private over = false;

  constructor(private deps: BrainWireDeps) {}

  /** what the last check said: true the gateway answers, false it doesn't, undefined never asked (or signed out) */
  get on(): boolean | undefined { return this.known; }
  /** the last ticket was refused because the free week is over: the gateway is there still, and answers nobody until a plan */
  get ended(): boolean { return this.over; }
  /** asked at least once since the last reset */
  get asked(): boolean { return this.checkedAt > 0; }

  private get f(): typeof fetch { return this.deps.fetch ?? fetch; }
  private auth(): string {
    const token = this.deps.token();
    if (!token) throw new RpcError('signed_out', 'Sign in first.');
    return `Bearer ${token}`;
  }

  /** Forget what was known (signed out, another account). */
  reset(): void {
    this.known = undefined;
    this.checkedAt = 0;
    this.over = false;
  }

  /** Asks the gateway whether it answers for this account, unless asked within CHECK_EVERY_MS (`force`: now). */
  check(force = false): Promise<boolean | undefined> {
    if (this.checking) return this.checking;
    if (!force && this.checkedAt && Date.now() - this.checkedAt < CHECK_EVERY_MS) return Promise.resolve(this.known);
    if (!this.deps.token()) { this.reset(); return Promise.resolve(undefined); }
    const p = (async () => {
      try {
        const r = await this.f(`${brainGatewayBase(this.deps.baseUrl)}/api/health`, { headers: { authorization: this.auth() }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (r.ok) {
          const body = (await r.json().catch(() => null)) as { ok?: unknown } | null;
          this.known = body?.ok === true;
        } else if (r.status === 404 || r.status === 403) this.known = false;
        else { this.retrySoon(); return this.known; }
        this.checkedAt = Date.now();
        this.over = false;
        return this.known;
      } catch (e) {
        this.deps.log.debug('cloud brain: asking its gateway failed', errMsg(e));
        this.retrySoon();
        return this.known;
      }
    })().finally(() => { this.checking = null; });
    this.checking = p;
    return p;
  }

  /** an answer that didn't come: asked again RETRY_MS on, not with every read of the account */
  private retrySoon(): void { this.checkedAt = Date.now() - CHECK_EVERY_MS + RETRY_MS; }

  /**
   * A ticket for the gateway's socket, as its whole address. A refusal keeps the backend's code (`brain_off`,
   * `free_ended`, `unauthorized`) so the window can say it; anything else is `unreachable`. `account`: a shared
   * plan's or team's brain, by its id.
   */
  async ticket(account?: string): Promise<BrainWireTicket> {
    let r: Response;
    try {
      r = await this.f(`${this.deps.baseUrl}/v1/brain/ticket`, { method: 'POST', headers: { authorization: this.auth(), 'content-type': 'application/json' }, body: JSON.stringify(account ? { account } : {}), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (e) {
      if (e instanceof RpcError) throw e;
      throw new RpcError('unreachable', errMsg(e));
    }
    const body = (await r.json().catch(() => null)) as { ticket?: unknown; expiresAt?: unknown; error?: { code?: unknown; message?: unknown } } | null;
    if (!r.ok || typeof body?.ticket !== 'string') {
      const code = typeof body?.error?.code === 'string' ? body.error.code : r.status === 401 ? 'unauthorized' : 'unreachable';
      const message = typeof body?.error?.message === 'string' ? body.error.message : `The cloud answered ${r.status}.`;
      // a refusal that holds: the gateway isn't the way any more
      if (!account && (r.status === 403 || r.status === 404)) { this.known = false; this.checkedAt = Date.now(); this.over = code === 'free_ended'; }
      throw new RpcError(r.status === 401 || r.status === 403 ? code : 'unreachable', message);
    }
    return { url: brainGatewaySocketUrl(this.deps.baseUrl, body.ticket), expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : Date.now() + 60_000 };
  }

  /** One of the gateway's own HTTP paths (a file, a page, an upload) with the session; the bytes come back whole. */
  async fetch(path: string, o: BrainWireFetch = {}): Promise<BrainWireResponse> {
    const method = o.method ?? 'GET';
    if (!wirePathOk(path, method)) throw new RpcError('bad_path', 'That isn’t one of the cloud’s files.');
    const headers: Record<string, string> = { authorization: this.auth() };
    if (o.type) headers['content-type'] = o.type;
    if (o.range && /^bytes=\d*-\d*$/.test(o.range)) headers.range = o.range;
    let r: Response;
    try {
      r = await this.f(`${brainGatewayBase(this.deps.baseUrl)}${brainPathFor(path, o.account)}`, { method, headers, ...(o.body ? { body: o.body as unknown as BodyInit } : {}), signal: AbortSignal.timeout(path === EXPORT_PATH ? EXPORT_TIMEOUT_MS : path === BUNDLE_PATH ? BUNDLE_TIMEOUT_MS : method === 'POST' ? 5 * 60_000 : 60_000) });
    } catch (e) {
      throw new RpcError('unreachable', errMsg(e));
    }
    const size = Number(r.headers.get('content-length') ?? 0);
    if (size > WIRE_FETCH_MAX) { await r.body?.cancel().catch(() => undefined); throw new RpcError('too_large', 'That file is too large to show here.'); }
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length > WIRE_FETCH_MAX) throw new RpcError('too_large', 'That file is too large to show here.');
    return { status: r.status, type: r.headers.get('content-type') ?? 'application/octet-stream', bytes };
  }
}
