/**
 * The plain socket to an account's brain (the computer's wire protocol at `/v1/brain/gw`): a WebSocket that asks for a
 * ticket first. A browser can't put a session on a WebSocket, so the app asks the backend for a short-lived ticket
 * (`POST /v1/brain/ticket`, with its session) and opens `…/v1/brain/gw/ws?ticket=…` with it. `GatewayClient`
 * opens sockets synchronously, so this stands in for one while the ticket comes: it reads as connecting, then as the
 * real socket. A refusal of the ticket (signed out, the brain off, the free week over) is said the way a computer
 * refuses a device, as a hello that isn't ok, so the client stops retrying until it is asked to; anything else (the
 * network) closes the socket and the client retries as it does for a computer.
 */
import { GatewayError } from './errors';
import type { WebSocketLike } from './relaySession';

/** where the brain's gateway lives under a backend (`/v1/brain/gw`: `/ws`, `/api/health`, `/api/files`, `/files/:id`) */
export const BRAIN_GATEWAY_PATH = '/v1/brain/gw';

/** The gateway's base under a backend's address (`https://appu.bot/app` → `https://appu.bot/app/v1/brain/gw`). */
export function brainGatewayBase(backendUrl: string): string {
  return `${backendUrl.replace(/\/+$/, '')}${BRAIN_GATEWAY_PATH}`;
}

/** The socket's address for a ticket (`wss://…/v1/brain/gw/ws?ticket=…`). */
export function brainGatewaySocketUrl(backendUrl: string, ticket: string): string {
  return `${brainGatewayBase(backendUrl).replace(/^http/, 'ws')}/ws?ticket=${encodeURIComponent(ticket)}`;
}

/** One of the brain's paths, for another account's brain (a shared plan's or a team's) when one is named; with none, the person's own. */
export function brainPathFor(path: string, account?: string): string {
  return account ? `${path}${path.includes('?') ? '&' : '?'}account=${encodeURIComponent(account)}` : path;
}

/** A ticket's refusal the person has to act on: the client is told `unauthorized` with it and stops retrying. */
export class TicketRefused extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

export interface TicketSocketOptions {
  /** the socket's whole address with a fresh ticket on it; throws `TicketRefused` when the backend said no */
  url(): Promise<string>;
  /** opens the real socket (default: the platform's WebSocket) */
  open?(url: string): WebSocketLike;
}

type Handler = ((ev: any) => void) | null;

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 3;

class TicketSocket implements WebSocketLike {
  onopen: Handler = null;
  onmessage: Handler = null;
  onerror: Handler = null;
  onclose: Handler = null;
  private real: WebSocketLike | null = null;
  private ended = false;

  constructor(private o: TicketSocketOptions) {
    void this.start();
  }

  get readyState(): number {
    if (this.real) return this.real.readyState;
    return this.ended ? CLOSED : CONNECTING;
  }

  send(data: string): void {
    if (!this.real || this.real.readyState !== OPEN) throw new Error('WebSocket is not open');
    this.real.send(data);
  }

  close(code?: number, reason?: string): void {
    if (this.real) { this.real.close(code, reason); return; }
    if (this.ended) return;
    this.ended = true;
    // a socket closed before its ticket came: closed as a browser's would be, on a later tick
    queueMicrotask(() => this.onclose?.({ code: code ?? 1000, reason: reason ?? '' }));
  }

  private async start(): Promise<void> {
    let url: string;
    try {
      url = await this.o.url();
    } catch (e) {
      if (this.ended) return;
      if (e instanceof TicketRefused) {
        // as a computer refuses a device it doesn't know: the client stops until asked again
        this.ended = true;
        this.onmessage?.({ data: JSON.stringify({ type: 'hello', ok: false, code: 'unauthorized', error: e.message, reason: e.code }) });
        this.onclose?.({ code: 1008, reason: e.code });
        return;
      }
      this.ended = true;
      this.onerror?.({ error: e });
      this.onclose?.({ code: 1006, reason: e instanceof Error ? e.message : String(e) });
      return;
    }
    if (this.ended) return;
    let ws: WebSocketLike;
    try {
      ws = this.o.open ? this.o.open(url) : openPlatformSocket(url);
    } catch (e) {
      this.ended = true;
      this.onclose?.({ code: 1006, reason: e instanceof Error ? e.message : String(e) });
      return;
    }
    this.real = ws;
    ws.onopen = (ev: unknown) => this.onopen?.(ev);
    ws.onmessage = (ev: unknown) => this.onmessage?.(ev);
    ws.onerror = (ev: unknown) => this.onerror?.(ev);
    ws.onclose = (ev: unknown) => { this.ended = true; this.onclose?.(ev); };
  }
}

function openPlatformSocket(url: string): WebSocketLike {
  const WS = (globalThis as unknown as { WebSocket?: new (u: string) => WebSocketLike }).WebSocket;
  if (!WS) throw new GatewayError('no_websocket', 'No WebSocket implementation available');
  return new WS(url);
}

/** A socket for `GatewayClient.openSocket` that gets its ticket first (each open, so every reconnect has a fresh one). */
export function ticketSocket(o: TicketSocketOptions): WebSocketLike {
  return new TicketSocket(o);
}
