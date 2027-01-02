/**
 * Which of the cloud's two addresses this computer talks to. Some home networks let nothing through to appu.bot, where
 * the backend is, while the rest of the web works; the same backend answers at account.appubot.com too. So when a
 * request can't get through, both addresses are asked for something harmless (the price list) and the one that answers
 * is used from then on, for the next launch too: appu.bot first whenever it answers. Only the real backend has a second
 * address; staging, a test server or someone's own is reached at theirs alone.
 *
 * - Everything goes through `fetch` (the request's address is moved to the one in use) or `now` (the sockets).
 * - A request that failed is sent again at the other address only if it changes nothing, or never left this computer.
 * - Neither address answering while another site does means the network blocks AppuBot (`onBlocked`), not that the
 *   computer is offline.
 */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { VERSION_POLICY_URL } from '@appubot/chat-core';
import { errMsg } from '../util';

/** what both addresses are asked: public, and it changes nothing */
const ASK_PATH = '/v1/billing/catalog';
/** how long an address may take to answer that */
export const ANSWER_MS = 5_000;
/** addresses just compared aren't compared again for this long */
export const CHECK_AGAIN_MS = 10_000;
/** an address that answered this lately, and failed nothing since, is taken to work: a page opens there at once */
export const WORKS_FOR_MS = 30 * 60_000;
/** a request its caller gave up on after this long says something about the network */
export const SLOW_MS = 4_000;

export interface CloudAddressDeps {
  first: string;
  /** null: this backend has one address */
  second: string | null;
  /** exists while the second is the one that works */
  file: string;
  fetch?: typeof fetch;
  /** another address is in use from now on */
  onMoved?(): void;
  /** both addresses fail while the rest of the web answers (true), or one answers again (false) */
  onBlocked?(blocked: boolean): void;
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void };
}

export class CloudAddress {
  private onSecond: boolean;
  private blocks = false;
  private checking: Promise<void> | null = null;
  private checkedAt = -Infinity;
  private confirming: Promise<void> | null = null;
  /** when the address in use last answered; -Infinity after a request to it failed */
  private answeredAt = -Infinity;

  constructor(private deps: CloudAddressDeps) {
    this.onSecond = !!deps.second && existsSync(deps.file) && readKept(deps.file) === deps.second;
  }

  /** the address in use */
  get now(): string { return this.onSecond ? this.deps.second! : this.deps.first; }
  /** both addresses failed, and another site answered */
  get blocked(): boolean { return this.blocks; }

  /** an address of this backend's (https or wss), at the one in use; any other is left as it is */
  at(url: string): string {
    const ws = /^wss:/.test(url);
    const path = this.pathOf(ws ? url.replace(/^wss:/, 'https:') : url);
    if (path === null) return url;
    return `${ws ? this.now.replace(/^https:/, 'wss:') : this.now}${path}`;
  }

  private pathOf(url: string): string | null {
    for (const base of [this.deps.first, this.deps.second]) {
      if (base && (url === base || url.startsWith(`${base}/`))) return url.slice(base.length);
    }
    return null;
  }

  private get f(): typeof fetch { return this.deps.fetch ?? fetch; }

  /** `fetch`, with the backend's requests at the address in use */
  readonly fetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : null;
    const path = url === null ? null : this.pathOf(url);
    if (path === null || !this.deps.second) return this.f(input, init);
    const at = this.now;
    const since = Date.now();
    try {
      const res = await this.f(`${at}${path}`, init);
      this.setBlocked(false);
      if (this.now === at) this.answeredAt = Date.now();
      return res;
    } catch (e) {
      if (!init?.signal?.aborted || Date.now() - since >= SLOW_MS) this.answeredAt = -Infinity;
      if (init?.signal?.aborted) {
        if (Date.now() - since >= SLOW_MS) void this.check();
        throw e;
      }
      if (this.now === at) await this.check();
      if (this.now === at || init?.signal?.aborted || !mayGoAgain(init, e)) throw e;
      return this.f(`${this.now}${path}`, init);
    }
  };

  /** Before a page is opened in the browser, which can't change address by itself: the one in use answers. Asked only where it isn't known to (`WORKS_FOR_MS`): the person is waiting. */
  confirm(): Promise<void> {
    if (!this.deps.second || Date.now() - this.answeredAt < WORKS_FOR_MS) return Promise.resolve();
    this.confirming ??= this.ask().finally(() => { this.confirming = null; });
    return this.confirming;
  }

  private async ask(): Promise<void> {
    if (await this.answers(`${this.now}${ASK_PATH}`)) { this.setBlocked(false); this.answeredAt = Date.now(); }
    else await this.check();
  }

  /** Asks both addresses, and uses the one that answers. */
  check(): Promise<void> {
    if (!this.deps.second) return Promise.resolve();
    if (this.checking) return this.checking;
    if (Date.now() - this.checkedAt < CHECK_AGAIN_MS) return Promise.resolve();
    this.checking = this.compare().finally(() => { this.checkedAt = Date.now(); this.checking = null; });
    return this.checking;
  }

  private async compare(): Promise<void> {
    const second = this.answers(`${this.deps.second}${ASK_PATH}`);
    if (await this.answers(`${this.deps.first}${ASK_PATH}`)) this.use(false);
    else if (await second) this.use(true);
    else { this.setBlocked(await this.answers(VERSION_POLICY_URL)); return; }
    this.setBlocked(false);
    this.answeredAt = Date.now();
  }

  private async answers(url: string): Promise<boolean> {
    try {
      const r = await this.f(url, { signal: AbortSignal.timeout(ANSWER_MS) });
      void r.body?.cancel().catch(() => undefined);
      return true;
    } catch { return false; }
  }

  private use(second: boolean): void {
    if (this.onSecond === second) return;
    this.onSecond = second;
    try {
      if (second) writeFileSync(this.deps.file, JSON.stringify({ address: this.deps.second }));
      else rmSync(this.deps.file, { force: true });
    } catch (e) { this.deps.log.warn('cloud: the address that works could not be kept', errMsg(e)); }
    this.deps.log.info(`cloud: now at ${new URL(this.now).host}`);
    this.deps.onMoved?.();
  }

  private setBlocked(blocked: boolean): void {
    if (this.blocks === blocked) return;
    this.blocks = blocked;
    this.deps.onBlocked?.(blocked);
  }
}

function readKept(file: string): string | null {
  try { return String((JSON.parse(readFileSync(file, 'utf8')) as { address?: unknown }).address); } catch { return null; }
}

/** whether a request that failed may be sent a second time: a read, or one that never left this computer */
export function mayGoAgain(init: RequestInit | undefined, e: unknown): boolean {
  if (init?.body instanceof ReadableStream) return false;
  const method = (init?.method ?? 'GET').toUpperCase();
  return method === 'GET' || method === 'HEAD' || neverLeft(e);
}

const NO_CONNECTION = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
/** another site's certificate, or none that holds: no request is sent on such a connection */
const WRONG_SITE = /^(ERR_TLS_CERT_|CERT_|ERR_SSL_|SELF_SIGNED_CERT|DEPTH_ZERO_|UNABLE_TO_(GET|VERIFY))/;

/** The connection was never made, so the other side can't have read the request. */
export function neverLeft(e: unknown): boolean {
  const cause = (e as { cause?: unknown } | null)?.cause ?? e;
  const tries = (cause as { errors?: unknown[] } | null)?.errors;
  return (tries?.length ? tries : [cause]).every((x) => {
    const { code = '', syscall, message = '' } = (x ?? {}) as { code?: string; syscall?: string; message?: string };
    return syscall === 'connect' || NO_CONNECTION.has(code) || WRONG_SITE.test(code) || /before secure TLS connection was established/.test(message);
  });
}
