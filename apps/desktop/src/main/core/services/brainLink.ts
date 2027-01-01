/**
 * The account's brain as this core reaches it for itself (beside the window's own connection, renderer
 * `features/brain/brainWire.ts`): the menu bar lists its bots for a voice call and Hey Appu hands work to them. While
 * the brain answers as a gateway (`CloudAccountView.brainWire`) this holds one gateway client on the plain socket
 * (a ticket each time it opens, `brainWire.ts`), keeps the bots its hello and events name, and sends a message to
 * one of them with `chat.send` as any device does. Off, nothing is open and nothing is listed.
 */
import { WebSocket } from 'ws';
import { GatewayClient, TicketRefused, ticketSocket, type ConnectionState, type WebSocketLike } from '@appubot/client';
import type { Bot, EventPayload } from '@appubot/protocol';
import { RpcError, errMsg } from '../util';
import type { BrainWire } from './brainWire';

/** a ticket refusal the person has to act on (sign in, choose a plan): the link waits for the account to change */
const REFUSALS = new Set(['unauthorized', 'signed_out', 'brain_off', 'free_ended', 'forbidden']);

export interface BrainLinkDeps {
  wire: Pick<BrainWire, 'ticket'>;
  /** a shared plan's or team's brain, by its id; absent, the person's own */
  account?: string;
  /** the id this install goes by (the one it pairs with computers as) */
  deviceId(): string;
  hostName: string;
  version: string;
  openSocket?(url: string): WebSocketLike;
  /** each of the brain's notices (a reply done, a bot asking): the core raises it while the window is hidden */
  onNotice?(n: EventPayload<'notification'>): void;
  log: { info(...a: unknown[]): void; warn(...a: unknown[]): void; debug(...a: unknown[]): void };
}

export class BrainLink {
  private client: GatewayClient | null = null;
  private offs: (() => void)[] = [];
  private list: Bot[] = [];
  private listeners = new Set<() => void>();

  constructor(private deps: BrainLinkDeps) {}

  get on(): boolean { return this.client !== null; }
  get state(): ConnectionState | 'idle' { return this.client?.state ?? 'idle'; }
  /** the brain's bots as last heard */
  bots(): readonly Bot[] { return this.list; }
  has(botId: string): boolean { return this.list.some((b) => b.id === botId); }
  /** Hears each change of the bots (the menu bar draws itself again). */
  onChange(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  /** Holds the connection while the brain answers as a gateway; drops it (and its bots) when it doesn't. */
  follow(on: boolean): void {
    if (on) { if (!this.client) this.start(); return; }
    if (this.client) this.stop();
  }

  /** The account changed while a ticket was refused (a plan chosen, signed in again): try again. */
  retry(): void {
    if (this.client?.state === 'unauthorized') this.client.connect();
  }

  private start(): void {
    const client = new GatewayClient({
      baseUrl: 'https://brain.invalid', token: '',
      device: { id: this.deps.deviceId(), name: this.deps.hostName.slice(0, 80) || 'My computer', platform: 'desktop', appVersion: this.deps.version },
      connectTimeoutMs: 20_000,
      openSocket: () => ticketSocket({
        url: async () => {
          try { return (await this.deps.wire.ticket(this.deps.account)).url; } catch (e) {
            if (e instanceof RpcError && REFUSALS.has(e.code)) throw new TicketRefused(e.code, e.message);
            throw e;
          }
        },
        ping: true,
        open: this.deps.openSocket ?? ((url) => new WebSocket(url, { handshakeTimeout: 15_000 }) as unknown as WebSocketLike),
      }),
      log: (...a: unknown[]) => this.deps.log.debug('cloud brain link:', ...a),
    });
    this.client = client;
    this.offs = [
      client.on('hello' as never, ((snap: { bots?: Bot[] }) => { this.set(snap?.bots ?? []); }) as never),
      client.on('bot.updated', (b) => { this.set([...this.list.filter((x) => x.id !== b.id), b]); }),
      client.on('bot.deleted', (p) => { this.set(this.list.filter((x) => x.id !== p.id)); }),
      client.on('notification', (n) => { try { this.deps.onNotice?.(n); } catch (e) { this.deps.log.warn('cloud brain link: a notice failed', errMsg(e)); } }),
      client.onState((s, err) => { if (s === 'unauthorized') this.deps.log.info('cloud brain link: refused', err ?? ''); }),
    ];
    this.deps.log.info('cloud brain link: following the brain’s gateway');
    client.connect();
  }

  private stop(): void {
    for (const off of this.offs) off();
    this.offs = [];
    this.client?.close();
    this.client = null;
    this.set([]);
  }

  shutdown(): void { this.stop(); }

  private set(bots: Bot[]): void {
    const before = JSON.stringify(this.list.map((b) => [b.id, b.name]));
    this.list = bots;
    if (JSON.stringify(bots.map((b) => [b.id, b.name])) === before) return;
    for (const fn of this.listeners) { try { fn(); } catch (e) { this.deps.log.warn('cloud brain link: a listener failed', errMsg(e)); } }
  }

  /** A message to one of the brain's bots (its current chat), as any device sends one; the chat and the reply's ids. */
  async send(botId: string, text: string): Promise<{ threadId: string; agentMessageId: string }> {
    const c = this.client;
    if (!c) throw new RpcError('unavailable', 'The cloud isn’t on for this account.');
    if (c.state !== 'connected') await this.connected(c);
    try {
      const r = await c.call('chat.send', { botId, text, attachments: [], images: [] });
      return { threadId: r.userMessage.threadId, agentMessageId: r.agentMessageId };
    } catch (e) {
      throw new RpcError('cloud_error', errMsg(e));
    }
  }

  private connected(c: GatewayClient, ms = 20_000): Promise<void> {
    if (c.state === 'idle' || c.state === 'closed' || c.state === 'unauthorized') c.connect();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new RpcError('unavailable', 'The cloud didn’t answer.')); }, ms);
      const off = c.onState((s, err) => {
        if (s === 'connected') { clearTimeout(timer); off(); resolve(); }
        else if (s === 'unauthorized' || s === 'incompatible') { clearTimeout(timer); off(); reject(new RpcError('unavailable', err ?? 'The cloud refused this computer.')); }
      });
    });
  }
}
