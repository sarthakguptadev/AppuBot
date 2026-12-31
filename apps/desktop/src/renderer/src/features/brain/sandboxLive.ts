/**
 * The bot browser on the computer on demand (protocol `sandbox.ts`): the brain doesn't carry its frames, so its
 * watching and input (`browser.watch`, `control`, `input`) go to the computer's own live socket, opened from the
 * screen's `live` link (signed for a minute, asked again on each open) with the same gateway client, and its events
 * (`browser.frame`, `browser.state`) come back to the brain's client's listeners. Everything else still goes through
 * the brain. Opened on the first of those calls; closed a little after the last bot browser stops being watched. An
 * account with several computers has a socket to each bot's own.
 */
import { GatewayClient, GatewayError, TicketRefused, ticketSocket } from '@appubot/client';
import type { EventName, MethodName } from '@appubot/protocol';
import type { GatewayLike } from '../../lib/gateway';

/** what the live socket carries for the bot browser (`browser.status` goes through the brain: an open socket holds the computer) */
export const SANDBOX_BROWSER_METHODS: ReadonlySet<string> = new Set(['browser.watch', 'browser.control', 'browser.input']);
const isBrowserEvent = (event: string): boolean => event === 'browser.frame' || event === 'browser.state';
/** nobody watching a bot browser for this long closes the live socket */
export const SANDBOX_LIVE_GRACE_MS = 30_000;
const CONNECT_WAIT_MS = 20_000;

export interface SandboxLiveOptions {
  /** which of several computers a bot works on (its id); undefined: the account's one */
  computerOf?(botId: string): string | undefined;
  /** the live socket's address, freshly signed (`cloudAccount.sandboxScreen` `.live`) */
  liveUrl(computer?: string): Promise<string>;
  /** the account's computer is the one on demand and it is ready (else the brain answers: there is no browser to watch) */
  on(computer?: string): boolean;
  device: { id: string; name: string; platform: 'desktop' | 'web'; appVersion?: string };
  /** a client for tests */
  make?(o: ConstructorParameters<typeof GatewayClient>[0]): Pick<GatewayClient, 'call' | 'onAny' | 'onState' | 'connect' | 'close' | 'state'>;
}

/** The brain's client with the bot browser's methods routed to the computer's live socket. */
export function withSandboxLive<C extends GatewayLike>(brain: C, o: SandboxLiveOptions): C {
  const call = brain.call.bind(brain);
  const onAny = brain.onAny.bind(brain);
  const close = brain.close.bind(brain);
  const listeners = new Set<(event: EventName, payload: unknown, seq: number) => void>();
  const sockets = new Map<string | undefined, ReturnType<typeof socketTo>>();
  const socketOf = (computer: string | undefined): ReturnType<typeof socketTo> => {
    let s = sockets.get(computer);
    if (!s) { s = socketTo(computer, o, (event, payload, seq) => { for (const fn of listeners) fn(event, payload, seq); }); sockets.set(computer, s); }
    return s;
  };

  return Object.assign(brain, {
    onAny: (fn: (event: EventName, payload: unknown, seq: number) => void) => {
      listeners.add(fn);
      const off = onAny(fn);
      return () => { listeners.delete(fn); off(); };
    },
    call: (async (method: MethodName, params?: unknown, opts?: unknown) => {
      if (SANDBOX_BROWSER_METHODS.has(method)) {
        const computer = o.computerOf?.((params as { botId: string }).botId);
        // a computer that went: its socket would only ask for links it can't have
        for (const [id, s] of sockets) if (!o.on(id)) { s.close(); sockets.delete(id); }
        if (o.on(computer)) return socketOf(computer).call(method, params, opts);
      }
      return (call as (m: MethodName, p?: unknown, x?: unknown) => Promise<unknown>)(method, params, opts);
    }) as C['call'],
    close: () => { for (const s of sockets.values()) s.close(); sockets.clear(); close(); },
  });
}

/** The live socket to one computer: opened on its first call, closed a little after nobody watches a browser on it. */
function socketTo(computer: string | undefined, o: SandboxLiveOptions, forward: (event: EventName, payload: unknown, seq: number) => void) {
  const watched = new Set<string>();
  let live: ReturnType<NonNullable<SandboxLiveOptions['make']>> | null = null;
  let grace: ReturnType<typeof setTimeout> | null = null;

  const open = (): NonNullable<typeof live> => {
    if (live) return live;
    const opts = {
      baseUrl: 'https://sandbox.invalid', token: '', device: o.device, connectTimeoutMs: CONNECT_WAIT_MS,
      openSocket: () => ticketSocket({
        url: async () => {
          // a computer that went, or a refusal (too many links): asking again on a timer wouldn't help
          if (!o.on(computer)) throw new TicketRefused('not_ready', 'The computer isn’t on.');
          try { return await o.liveUrl(computer); } catch (e) { throw new TicketRefused('unavailable', e instanceof Error ? e.message : String(e)); }
        },
      }),
    };
    const c = o.make ? o.make(opts) : new GatewayClient(opts);
    c.onAny((event, payload, seq) => { if (isBrowserEvent(event)) forward(event, payload, seq); });
    // back after a drop: the computer forgot who watches
    let dropped = false;
    c.onState((s) => {
      if (s !== 'connected') { dropped ||= s === 'reconnecting' || s === 'closed'; return; }
      if (!dropped) return;
      dropped = false;
      for (const botId of watched) void c.call('browser.watch', { botId, on: true }).catch(() => undefined);
    });
    c.connect();
    live = c;
    return c;
  };
  const drop = (): void => { if (grace) { clearTimeout(grace); grace = null; } live?.close(); live = null; };
  const ready = (c: NonNullable<typeof live>): Promise<void> => {
    if (c.state === 'connected') return Promise.resolve();
    if (c.state === 'idle' || c.state === 'closed' || c.state === 'unauthorized') c.connect();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new GatewayError('unavailable', 'The computer’s screen didn’t answer.')); }, CONNECT_WAIT_MS);
      const off = c.onState((s, err) => {
        if (s === 'connected') { clearTimeout(timer); off(); resolve(); }
        else if (s === 'unauthorized' || s === 'incompatible') { clearTimeout(timer); off(); reject(new GatewayError('unavailable', err ?? 'The computer’s screen refused this app.')); }
      });
    });
  };

  return {
    close: () => { watched.clear(); drop(); },
    call: async (method: MethodName, params: unknown, opts: unknown): Promise<unknown> => {
      if (method === 'browser.watch') {
        const p = params as { botId: string; on: boolean };
        if (p.on) watched.add(p.botId); else watched.delete(p.botId);
        // a stop with nothing open needs no socket
        if (!p.on && !live) return { botId: p.botId, state: 'off', tabs: [], control: null };
      }
      if (grace) { clearTimeout(grace); grace = null; }
      const c = open();
      try {
        await ready(c);
        return await (c.call as (m: MethodName, p?: unknown, x?: unknown) => Promise<unknown>)(method, params, opts);
      } catch (e) {
        if (method === 'browser.watch') watched.delete((params as { botId: string }).botId);
        throw e;
      } finally {
        if (grace) clearTimeout(grace);
        grace = watched.size ? null : setTimeout(drop, SANDBOX_LIVE_GRACE_MS);
      }
    },
  };
}
