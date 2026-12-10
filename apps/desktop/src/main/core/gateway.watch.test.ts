/**
 * A watch connection (`WATCH_FEATURE`): an app listing every computer's bots follows this one's list without being a
 * device using it. It gets the hello and the list's events alone (a reply's parts too, for what a working bot's picture
 * shows), no pictures, no requests but its person's presence and a bot's pin or place, and it is never one of
 * `onlineDevices` (what a cloud computer's presence counts as someone connected) nor online in the device list, saying
 * its person is at the desk or not.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import { THREADS_FEATURE, WATCH_CALLS_FEATURE, WATCH_FEATURE, type EventName } from '@appubot/protocol';
import { watchMayCall } from './gateway';
import { createCore, type Core } from './app';
import { FakeRuntime } from './testing/fakeRuntime';
import { silentLogger } from './util';

const WS = WebSocket as unknown as typeof globalThis.WebSocket;
let core: Core;
let root: string;
let base: string;
const clients: GatewayClient[] = [];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-gw-watch-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  base = `http://127.0.0.1:${core.gateway.port}`;
});

afterAll(async () => {
  for (const c of clients) c.close();
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

async function pairDevice(id: string): Promise<{ token: string; deviceId: string }> {
  const info = await core.services.devices.startPairing();
  const res = await fetch(`${base}/api/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: info.code, device: { id, name: id, platform: 'desktop' } }) });
  return res.json() as Promise<{ token: string; deviceId: string }>;
}

function open(token: string, id: string, features: string[]): Promise<GatewayClient> {
  const c = new GatewayClient({ baseUrl: base, token, device: { id, name: id, platform: 'desktop' }, WebSocketImpl: WS, features });
  clients.push(c);
  return new Promise((resolve, reject) => {
    const off = c.onState((s, err) => {
      if (s === 'connected') { off(); resolve(c); }
      if (s === 'unauthorized') { off(); reject(new Error(err)); }
    });
    c.connect();
  });
}

const until = async (test: () => boolean, ms = 15_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

describe('a watch connection', () => {
  it('follows the list, and is never a device using the computer', async () => {
    const { token, deviceId } = await pairDevice('watching-mac');
    const watch = await open(token, 'watching-mac', [THREADS_FEATURE, WATCH_FEATURE]);
    expect(watch.serverFeatures).toContain(WATCH_FEATURE);
    expect(watch.serverFeatures).toContain(WATCH_CALLS_FEATURE);
    expect(watch.snapshot?.bots).toBeDefined();
    const heard: EventName[] = [];
    watch.onAny((e) => { heard.push(e); });

    // not online: not what a cloud computer's presence counts, not online in the device list
    expect(core.gateway.onlineDevices().size).toBe(0);
    expect(core.services.devices.get(deviceId)?.online).toBeFalsy();

    // the list's events come, and a reply's parts; settings and pictures don't
    const bot = core.services.bots.create({ name: 'Ada', providerId: 'claude-code' });
    core.ctx.bus.emit('message.delta', { threadId: 't', messageId: 'm', partIndex: 0, partType: 'text', delta: 'hi' } as never);
    core.ctx.bus.emit('settings.updated', core.services.settings.get() as never);
    core.ctx.bus.emit('computer.frame', { id: 'f1', data: '', mimeType: 'image/png', width: 1, height: 1, ts: Date.now() });
    core.services.bots.update(bot.id, { name: 'Ada Lovelace' });
    await until(() => heard.filter((e) => e === 'bot.updated').length >= 2 && heard.includes('message.delta'));
    await new Promise((r) => setTimeout(r, 100));
    expect(heard.every((e) => e === 'bot.updated' || e === 'thread.updated' || e === 'message.delta')).toBe(true);

    // it asks nothing else of the computer: only its person's presence, and a bot's pin or place
    await expect(watch.call('bots.list')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(watch.call('bots.update', { id: bot.id, patch: { name: 'Eve' } })).rejects.toMatchObject({ code: 'forbidden' });
    await watch.call('bots.update', { id: bot.id, patch: { pinned: true, order: 2 } });
    expect(core.services.bots.get(bot.id)).toMatchObject({ pinned: true, order: 2, name: 'Ada Lovelace' });
    await watch.call('devices.presence', { foreground: true, desk: true });
    expect(core.gateway.atDesk(undefined)).toBe(true);
    expect(core.gateway.onlineDevices().size).toBe(0);
    expect(core.services.devices.get(deviceId)?.online).toBeFalsy();
    expect(watch.state).toBe('connected');

    // the same device opening the computer for real is online; its watch closing doesn't take that away
    const real = await open(token, 'watching-mac', [THREADS_FEATURE]);
    expect(real.serverFeatures).toContain(WATCH_FEATURE);
    await until(() => core.gateway.onlineDevices().has(deviceId));
    watch.close();
    await new Promise((r) => setTimeout(r, 100));
    expect(core.gateway.onlineDevices().has(deviceId)).toBe(true);
    expect(core.services.devices.get(deviceId)?.online).toBe(true);
    real.close();
    await until(() => core.gateway.onlineDevices().size === 0);
  });

  it('takes presence and a bot\'s pin or place alone', () => {
    expect(watchMayCall('devices.presence', { foreground: true })).toBe(true);
    expect(watchMayCall('bots.update', { id: 'b', patch: { pinned: false } })).toBe(true);
    expect(watchMayCall('bots.update', { id: 'b', patch: { order: 1 } })).toBe(true);
    expect(watchMayCall('bots.update', { id: 'b', patch: { order: 1, providerId: 'x' } })).toBe(false);
    expect(watchMayCall('bots.update', { id: 'b', patch: {} })).toBe(false);
    expect(watchMayCall('bots.update', { id: 'b' })).toBe(false);
    expect(watchMayCall('bots.delete', { id: 'b' })).toBe(false);
    expect(watchMayCall('chat.send', { threadId: 't', text: 'hi' })).toBe(false);
  });
});
