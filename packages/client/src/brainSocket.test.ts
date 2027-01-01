import { afterEach, describe, expect, test, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@appubot/protocol';
import { GatewayClient, TicketRefused, brainGatewayBase, brainGatewaySocketUrl, ticketSocket, type ConnectionState } from './index';
import type { WebSocketLike } from './connect';

/** the brain's socket as the test plays it: opens on a later tick, records what the client said */
class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: WebSocketLike['onopen'] = null;
  onmessage: WebSocketLike['onmessage'] = null;
  onerror: WebSocketLike['onerror'] = null;
  onclose: WebSocketLike['onclose'] = null;
  constructor(readonly url: string) { queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
  send(data: string) { this.sent.push(JSON.parse(data) as Record<string, unknown>); }
  close(code = 1000, reason = '') { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code, reason }); }
  hello(seq = 1) { this.onmessage?.({ data: JSON.stringify({ type: 'hello', ok: true, serverVersion: 'cloud', protocolVersion: PROTOCOL_VERSION, deviceId: 'dev_1', role: 'owner', seq, bootId: 'b1', features: ['batch', 'brain'], snapshot: { bots: [] } }) }); }
}

/** one the backend answers `ping` on, until the network under it goes (`gone`): then nothing comes, not even a close */
class PingedSocket extends FakeSocket {
  pings = 0;
  gone = false;
  mute = false;
  override send(data: string) {
    if (data !== 'ping') { super.send(data); return; }
    this.pings += 1;
    if (!this.gone && !this.mute) queueMicrotask(() => this.onmessage?.({ data: 'pong' }));
  }
  override close(code = 1000, reason = '') { if (this.gone) this.readyState = 2; else super.close(code, reason); }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const BACKEND = 'https://appu.bot/app';

function rig(ticket: () => Promise<string>) {
  const sockets: FakeSocket[] = [];
  const states: ConnectionState[] = [];
  let asked = 0;
  const c = new GatewayClient({
    baseUrl: brainGatewayBase(BACKEND), token: '', device: { id: 'dev_1', name: 'Mac', platform: 'desktop' }, connectTimeoutMs: 0,
    openSocket: () => ticketSocket({
      url: async () => { asked += 1; return brainGatewaySocketUrl(BACKEND, await ticket()); },
      open: (u) => { const s = new FakeSocket(u); sockets.push(s); return s; },
    }),
  });
  c.onState((s, err) => states.push(err && s === 'unauthorized' ? `unauthorized:${err}` as ConnectionState : s));
  return { c, sockets, states, asked: () => asked };
}

describe('the brain’s plain socket', () => {
  test('addresses: the gateway sits under the backend, the socket carries the ticket', () => {
    expect(brainGatewayBase('https://appu.bot/app/')).toBe('https://appu.bot/app/v1/brain/gw');
    expect(brainGatewaySocketUrl('https://appu.bot/app', 'bt1.a.b')).toBe('wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b');
    expect(brainGatewaySocketUrl('http://127.0.0.1:8787', 'x y')).toBe('ws://127.0.0.1:8787/v1/brain/gw/ws?ticket=x%20y');
  });

  test('asks for a ticket, opens the socket with it, and speaks the wire as to a computer', async () => {
    const { c, sockets } = rig(async () => 't1');
    c.connect();
    expect(c.state).toBe('connecting');
    await tick();
    expect(sockets).toHaveLength(1);
    expect(sockets[0]!.url).toBe('wss://appu.bot/app/v1/brain/gw/ws?ticket=t1');
    expect(sockets[0]!.sent[0]).toMatchObject({ type: 'connect', device: { id: 'dev_1', platform: 'desktop' } });
    sockets[0]!.hello(4);
    expect(c.state).toBe('connected');
    expect(c.serverFeatures).toContain('brain');
    expect(c.lastSeq).toBe(4);
  });

  test('a drop asks for a fresh ticket and resumes from the last seq', async () => {
    let n = 0;
    const { c, sockets, asked } = rig(async () => `t${++n}`);
    c.connect();
    await tick();
    sockets[0]!.hello(7);
    sockets[0]!.close(1006, 'gone');
    expect(c.state).toBe('reconnecting');
    await new Promise((r) => setTimeout(r, 1700));
    await tick();
    expect(asked()).toBe(2);
    expect(sockets[1]!.url).toContain('ticket=t2');
    expect(sockets[1]!.sent[0]).toMatchObject({ type: 'connect', lastSeq: 7, bootId: 'b1' });
  });

  test('a refused ticket (brain off, free week over) is unauthorized with the backend’s words, and not retried', async () => {
    const { c, sockets, states, asked } = rig(async () => { throw new TicketRefused('free_ended', 'Choose a plan to keep your bots running in the cloud.'); });
    c.connect();
    await tick();
    expect(sockets).toHaveLength(0);
    expect(c.state).toBe('unauthorized');
    expect(states).toContain('unauthorized:Choose a plan to keep your bots running in the cloud.');
    await new Promise((r) => setTimeout(r, 1200));
    expect(asked()).toBe(1);
    c.connect();
    await tick();
    expect(asked()).toBe(2);
  });

  test('the network failing on the ticket closes the socket and the client retries', async () => {
    let fail = true;
    const { c, sockets, asked } = rig(async () => { if (fail) throw new Error('offline'); return 'ok'; });
    c.connect();
    await tick();
    expect(c.state).toBe('reconnecting');
    fail = false;
    await new Promise((r) => setTimeout(r, 1700));
    await tick();
    expect(asked()).toBe(2);
    expect(sockets).toHaveLength(1);
  });

  test('closed while its ticket is on the way: no socket opens', async () => {
    let give: (t: string) => void = () => undefined;
    const { c, sockets } = rig(() => new Promise<string>((r) => { give = r; }));
    c.connect();
    c.close();
    give('late');
    await tick();
    expect(sockets).toHaveLength(0);
    expect(c.state).toBe('closed');
  });
});

describe('a connection that went silent', () => {
  afterEach(() => { vi.useRealTimers(); });
  const open = async (mute = false) => {
    vi.useFakeTimers();
    const sockets: PingedSocket[] = [];
    const c = new GatewayClient({
      baseUrl: brainGatewayBase(BACKEND), token: '', device: { id: 'dev_1', name: 'Mac', platform: 'desktop' },
      openSocket: () => ticketSocket({ url: async () => 'wss://x', ping: true, open: (u) => { const s = new PingedSocket(u); s.mute = mute; sockets.push(s); return s; } }),
    });
    c.connect();
    await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.hello(3);
    return { c, sockets };
  };

  test('stays up through hours of quiet while ping is answered', async () => {
    const { c, sockets } = await open();
    await vi.advanceTimersByTimeAsync(2 * 3600_000);
    expect(c.state).toBe('connected');
    expect(sockets).toHaveLength(1);
    c.close();
  });

  test('is closed within 35 seconds, and the client connects again from where it was', async () => {
    const { c, sockets } = await open();
    sockets[0]!.gone = true;
    await vi.advanceTimersByTimeAsync(35_000);
    expect(c.state).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sockets[1]!.sent[0]).toMatchObject({ type: 'connect', lastSeq: 3, bootId: 'b1' });
    sockets[1]!.hello(3);
    expect(c.state).toBe('connected');
    c.close();
  });

  test('a message sent into it is told within 15 seconds', async () => {
    const { c, sockets } = await open();
    await vi.advanceTimersByTimeAsync(10_000);
    sockets[0]!.gone = true;
    const failed = c.call('system.ping').catch((e: { code?: string }) => e.code);
    await vi.advanceTimersByTimeAsync(15_100);
    expect(await failed).toBe('disconnected');
    c.close();
  });

  test('a large message has the time a slow connection needs to send it', async () => {
    const { c, sockets } = await open();
    await vi.advanceTimersByTimeAsync(10_000);
    sockets[0]!.mute = true;
    void c.call('chat.send', { botId: 'b', text: 'x'.repeat(1_600_000) } as never, { timeoutMs: 0 }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(100_000);
    expect(c.state).toBe('connected');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(c.state).toBe('reconnecting');
    c.close();
  });

  test('a backend that never answers ping is left alone', async () => {
    const { c, sockets } = await open(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(c.state).toBe('connected');
    expect(sockets).toHaveLength(1);
    c.close();
  });
});
