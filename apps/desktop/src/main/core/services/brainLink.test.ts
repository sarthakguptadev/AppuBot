/**
 * This core's own connection to the brain's gateway (brainLink.ts): held only while the brain answers as one, its
 * bots heard from the hello and the bot events, a message sent to one with `chat.send` as any device does, a refused
 * ticket waiting for the account to change, and nothing left when it is dropped.
 */
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '@appubot/protocol';
import type { WebSocketLike } from '@appubot/client';
import { RpcError } from '../util';
import { BrainLink } from './brainLink';

class FakeSocket implements WebSocketLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: WebSocketLike['onopen'] = null;
  onmessage: WebSocketLike['onmessage'] = null;
  onerror: WebSocketLike['onerror'] = null;
  onclose: WebSocketLike['onclose'] = null;
  constructor(readonly url: string) { queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
  send(d: string) {
    if (d === 'ping') { queueMicrotask(() => this.onmessage?.({ data: 'pong' })); return; }
    const f = JSON.parse(d) as Record<string, unknown>;
    this.sent.push(f);
    if (f.type === 'req' && f.method === 'chat.send') {
      const p = f.params as { botId: string; text: string };
      queueMicrotask(() => this.frame({ type: 'res', id: f.id, ok: true, result: { userMessage: { id: 'm1', threadId: `t-${p.botId}`, role: 'user', parts: [{ type: 'text', text: p.text }], status: 'complete', createdAt: 1, updatedAt: 1 }, agentMessageId: 'a1' } }));
    }
  }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code: 1000, reason: '' }); }
  frame(f: Record<string, unknown>) { this.onmessage?.({ data: JSON.stringify(f) }); }
  hello(bots: { id: string; name: string }[]) {
    this.frame({ type: 'hello', ok: true, serverVersion: 'cloud', protocolVersion: PROTOCOL_VERSION, deviceId: 'dev_mac', role: 'owner', seq: 1, bootId: 'b', features: ['brain'], snapshot: { bots } });
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const log = { info() {}, warn() {}, debug() {} };

function rig(ticket: () => Promise<{ url: string; expiresAt: number }> = async () => ({ url: 'wss://appu.bot/app/v1/brain/gw/ws?ticket=t', expiresAt: 1 }), onNotice?: (n: { title: string; threadId?: string }) => void) {
  const sockets: FakeSocket[] = [];
  let changes = 0;
  const link = new BrainLink({ wire: { ticket }, deviceId: () => 'dev_mac', hostName: 'Sarthak’s Mac', version: '1.2.3', log, ...(onNotice ? { onNotice } : {}), openSocket: (u) => { const s = new FakeSocket(u); sockets.push(s); return s; } });
  link.onChange(() => { changes += 1; });
  return { link, sockets, changes: () => changes };
}

describe('this core’s link to the brain’s gateway', () => {
  it('opens nothing until followed', async () => {
    const { link, sockets } = rig();
    link.follow(false);
    await tick();
    expect(sockets).toHaveLength(0);
    expect(link.bots()).toEqual([]);
  });

  it('hears the brain’s bots from its hello and its bot events, as this computer by its pairing id', async () => {
    const { link, sockets, changes } = rig();
    link.follow(true);
    await tick(); await tick();
    const ws = sockets[0]!;
    expect(ws.url).toBe('wss://appu.bot/app/v1/brain/gw/ws?ticket=t');
    expect(ws.sent[0]).toMatchObject({ type: 'connect', device: { id: 'dev_mac', name: 'Sarthak’s Mac', platform: 'desktop', appVersion: '1.2.3' } });
    ws.hello([{ id: 'c1', name: 'Atlas' }]);
    expect(link.bots().map((b) => b.name)).toEqual(['Atlas']);
    ws.frame({ type: 'event', event: 'bot.updated', payload: { id: 'c2', name: 'Nova' }, seq: 2 });
    ws.frame({ type: 'event', event: 'bot.deleted', payload: { id: 'c1' }, seq: 3 });
    expect(link.bots().map((b) => b.id)).toEqual(['c2']);
    expect(link.has('c2')).toBe(true);
    expect(changes()).toBe(3);
  });

  it('hands each of the brain’s notices on (the core raises them while the window is hidden)', async () => {
    const heard: { title: string; threadId?: string }[] = [];
    const { link, sockets } = rig(undefined, (n) => heard.push(n));
    link.follow(true);
    await tick(); await tick();
    sockets[0]!.hello([]);
    sockets[0]!.frame({ type: 'event', event: 'notification', payload: { id: 'ntf_1', title: 'Atlas finished', body: 'Done.', threadId: 't1', level: 'success', ts: 1 }, seq: 2 });
    expect(heard).toEqual([expect.objectContaining({ title: 'Atlas finished', threadId: 't1' })]);
    link.shutdown();
  });

  it('sends a message to one of them with chat.send', async () => {
    const { link, sockets } = rig();
    link.follow(true);
    await tick(); await tick();
    sockets[0]!.hello([{ id: 'c1', name: 'Atlas' }]);
    await expect(link.send('c1', 'plan my trip')).resolves.toEqual({ threadId: 't-c1', agentMessageId: 'a1' });
    expect(sockets[0]!.sent.find((f) => f.type === 'req')).toMatchObject({ method: 'chat.send', params: { botId: 'c1', text: 'plan my trip', attachments: [], images: [] } });
  });

  it('a refused ticket stops it until the account changes (retry)', async () => {
    let refuse = true;
    const { link, sockets } = rig(async () => { if (refuse) throw new RpcError('free_ended', 'Choose a plan.'); return { url: 'wss://x/v1/brain/gw/ws?ticket=t2', expiresAt: 1 }; });
    link.follow(true);
    await tick(); await tick();
    expect(link.state).toBe('unauthorized');
    expect(sockets).toHaveLength(0);
    await expect(link.send('c1', 'hi')).rejects.toMatchObject({ code: 'unavailable' });
    refuse = false;
    link.retry();
    await tick(); await tick();
    expect(sockets).toHaveLength(1);
  });

  it('dropped: the socket closes and its bots go', async () => {
    const { link, sockets } = rig();
    link.follow(true);
    await tick(); await tick();
    sockets[0]!.hello([{ id: 'c1', name: 'Atlas' }]);
    link.follow(false);
    expect(sockets[0]!.readyState).toBe(3);
    expect(link.bots()).toEqual([]);
    expect(link.on).toBe(false);
    await expect(link.send('c1', 'hi')).rejects.toMatchObject({ code: 'unavailable' });
  });
});
