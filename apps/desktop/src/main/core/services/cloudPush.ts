/**
 * The account's push (`/v1/presence` on the backend): one socket per signed-in Mac that says, within seconds, when
 * one of the person's cloud computers wakes up or goes to sleep, so the window follows a turn Telegram, a routine or
 * the phone started without waiting for the next account read (`CloudAccountService`'s timer, two minutes apart).
 * Whatever it says, the account is read again: the push carries no state of its own.
 *
 * - The backend keeps the socket asleep between pushes and answers "ping" itself; one goes every PING_MS, and a socket
 *   that hears nothing for two of them is closed.
 * - It reconnects RETRY_MS apart, longer each time; a backend from before the push (any refused upgrade but 401/429)
 *   is asked again only after OLD_BACKEND_MS. Each reconnect reads the account once (what it missed meanwhile).
 * - It never touches a cloud computer: it talks to the backend alone, so nothing it does wakes one or holds one awake.
 */
import type { IncomingMessage } from 'node:http';
import { WebSocket } from 'ws';

export const PUSH_PATH = '/v1/presence';
export const PING_MS = 50_000;
export const RETRY_MS: readonly number[] = [5_000, 15_000, 60_000, 300_000];
export const OLD_BACKEND_MS = 60 * 60_000;

export interface CloudPushDeps {
  /** the backend's https address */
  baseUrl: string;
  /** the session token, null signed out */
  token(): string | null;
  /** a push (or a reconnect, which may have missed some): read the account again */
  onNudge(): void;
  log: { info(...a: unknown[]): void; debug(...a: unknown[]): void };
  /** the tests' stand-in for `ws` */
  socket?: (url: string, headers: Record<string, string>) => PushSocket;
}

/** what is used of a `ws` socket */
export interface PushSocket {
  on(e: 'open' | 'close', f: () => void): unknown;
  on(e: 'message', f: (data: unknown) => void): unknown;
  on(e: 'error', f: (err: Error) => void): unknown;
  on(e: 'unexpected-response', f: (req: unknown, res: Pick<IncomingMessage, 'statusCode'>) => void): unknown;
  send(data: string): void;
  terminate(): void;
}

export class CloudPush {
  private sock: PushSocket | null = null;
  private on = false;
  private failures = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private heardAt = 0;
  /** pushes heard (tests and the dev log) */
  readonly counts = { pushes: 0, opens: 0 };

  constructor(private deps: CloudPushDeps) {}

  /** Keeps the socket open from now on (no-op when it is). */
  start(): void {
    if (this.on) return;
    this.on = true;
    this.open();
  }

  /** Closes it and stops reconnecting. */
  stop(): void {
    this.on = false;
    if (this.retry) clearTimeout(this.retry);
    this.retry = null;
    this.drop();
  }

  get running(): boolean { return this.on; }

  private drop(): void {
    if (this.ping) clearInterval(this.ping);
    this.ping = null;
    const s = this.sock;
    this.sock = null;
    try { s?.terminate(); } catch { /* gone already */ }
  }

  private open(): void {
    const token = this.deps.token();
    if (!this.on || this.sock || !token || !/^https:\/\//.test(this.deps.baseUrl)) return;
    const url = `${this.deps.baseUrl.replace(/^https:/, 'wss:').replace(/\/+$/, '')}${PUSH_PATH}`;
    const headers = { authorization: `Bearer ${token}` };
    let s: PushSocket;
    try { s = this.deps.socket ? this.deps.socket(url, headers) : (new WebSocket(url, { headers, handshakeTimeout: 15_000 }) as unknown as PushSocket); } catch (e) { this.again(); this.deps.log.debug('cloud push: opening failed', String(e)); return; }
    this.sock = s;
    let refusedFor = 0;
    s.on('unexpected-response', (_req, res) => { refusedFor = res.statusCode ?? 0; s.terminate(); });
    s.on('error', (e) => this.deps.log.debug('cloud push:', e.message));
    s.on('open', () => {
      if (this.sock !== s) return;
      this.failures = 0;
      this.counts.opens += 1;
      this.heardAt = Date.now();
      this.ping = setInterval(() => {
        if (this.sock !== s) return;
        if (Date.now() - this.heardAt > PING_MS * 2) { this.deps.log.debug('cloud push: no answer, closing'); this.drop(); this.again(); return; }
        try { s.send('ping'); } catch { /* the close follows */ }
      }, PING_MS);
      (this.ping as { unref?: () => void }).unref?.();
      this.deps.onNudge();
    });
    s.on('message', (data) => {
      if (this.sock !== s) return;
      this.heardAt = Date.now();
      if (String(data) === 'pong') return;
      this.counts.pushes += 1;
      this.deps.onNudge();
    });
    s.on('close', () => {
      if (this.sock !== s) return;
      this.drop();
      // no session (401) or asked to slow down (429): the usual retry; any other refusal is a backend without the push
      this.again(refusedFor && refusedFor !== 401 && refusedFor !== 429 ? OLD_BACKEND_MS : undefined);
    });
  }

  private again(ms?: number): void {
    if (!this.on || this.retry) return;
    this.failures += 1;
    const wait = ms ?? RETRY_MS[Math.min(this.failures, RETRY_MS.length) - 1]!;
    if (ms) this.deps.log.info(`cloud push: not offered by this backend; asking again in ${Math.round(ms / 60_000)} min`);
    this.retry = setTimeout(() => { this.retry = null; this.open(); }, wait);
    (this.retry as { unref?: () => void }).unref?.();
  }
}
