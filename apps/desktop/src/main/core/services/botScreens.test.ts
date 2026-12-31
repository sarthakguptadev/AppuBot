/**
 * Every bot's own screen on your AppuBot computer (`botScreens.ts`): bots with a screen each act at the same time
 * without waiting for each other, there is no cap on how many, Take control holds one screen only, a screen that
 * can't start leaves its bot on the computer's own screen for the rest of that turn, an unused screen sleeps after
 * a while (not while watched) and wakes with the next step, and a deleted bot's screen goes for good. A host-less
 * computer (a Mac) keeps the one screen.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import type { ComputerAction } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import type { BotScreenHost } from './botScreens';
import type { CoreDeps, ScreenSource } from '../context';
import { controlKey } from './liveView';
import type { ComputerBackend } from './computer';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await wait(10); }
}

/** what reached which screen ('shared' or a bot's id), and the acts in flight at once */
interface World { acts: { screen: string; a: ComputerAction }[]; inFlight: number; most: number; hold: number }

function backend(world: World, screen: string): ComputerBackend {
  return {
    name: 'cua-driver',
    init: async () => undefined,
    permissions: async () => ({ accessibility: true, screenRecording: true }),
    requestPermissions: async () => undefined,
    screenSize: async () => ({ width: 1440, height: 900, scale: 1 }),
    screenshot: async () => ({ data: '', mimeType: 'image/png', width: 1440, height: 900 }),
    act: async (a) => {
      world.inFlight++;
      world.most = Math.max(world.most, world.inFlight);
      world.acts.push({ screen, a });
      await wait(world.hold);
      world.inFlight--;
      return { text: 'ok' };
    },
    shutdown: async () => undefined,
  };
}

function fakeHost(): BotScreenHost & { opened: string[]; closed: { botId: string; forget: boolean }[]; watching: Set<string>; failing: Set<string> } {
  const h = {
    opened: [] as string[],
    closed: [] as { botId: string; forget: boolean }[],
    watching: new Set<string>(),
    /** bots whose screen fails to start (say the memory ran out) */
    failing: new Set<string>(),
    open: async (botId: string) => {
      if (h.failing.has(botId)) throw new Error('Xvnc exited (1)');
      h.opened.push(botId);
      return { importCua: async () => ({}) };
    },
    close: async (botId: string, o: { forget: boolean }) => { h.closed.push({ botId, ...o }); },
    watched: (botId: string) => h.watching.has(botId),
  };
  return h;
}

let core: Core | undefined;
let root: string | undefined;
afterEach(async () => {
  await core?.stop();
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  core = undefined;
});

async function start(world: World, host?: BotScreenHost, extra: Partial<CoreDeps> = {}): Promise<Core> {
  root = mkdtempSync(join(tmpdir(), 'appubot-screens-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'AppuBot Cloud', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: (screen) => [backend(world, screen ?? 'shared')], helperTransport: () => null,
    cloud: { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 1 },
    ...(host ? { botScreens: host } : {}),
    ...extra,
  });
  await core.start();
  core.services.computer.settleMs = 0;
  return core;
}

/** a bot and a chat of its */
function botWithThread(c: Core, name: string): { botId: string; threadId: string } {
  const s = c.services;
  const bot = s.bots.create({ name, providerId: s.bots.list()[0]!.providerId, computerUse: true });
  return { botId: bot.id, threadId: s.threads.create({ botId: bot.id }).id };
}

/** what the chat says when a turn ends */
function endTurn(c: Core, threadId: string): void {
  for (const l of (c.services.chat as unknown as { completedListeners: Set<(e: unknown) => void> }).completedListeners) l({ threadId, botId: '', ok: true, message: { id: `msg_${threadId}` } });
}

const act = async (c: Core, threadId: string, key: string) => (await c.services.screens.forThread(threadId)).act({ type: 'key', key }, threadId);

describe('bots’ own screens', () => {
  it('gives two bots a screen each, and they act at the same time without waiting for each other', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 150 };
    const host = fakeHost();
    const c = await start(world, host);
    const ada = botWithThread(c, 'Ada');
    const bo = botWithThread(c, 'Bo');
    const [a, b] = await Promise.all([act(c, ada.threadId, 'a'), act(c, bo.threadId, 'b')]);
    expect(a.ok && b.ok).toBe(true);
    expect(a.text).not.toMatch(/Waited/);
    expect(b.text).not.toMatch(/Waited/);
    expect(world.most).toBe(2);
    expect(world.acts.map((x) => x.screen).sort()).toEqual([ada.botId, bo.botId].sort());
    expect(host.opened.sort()).toEqual([ada.botId, bo.botId].sort());
    const st = c.services.computer.status();
    expect(st.screens?.map((x) => [x.botId, x.state]).sort()).toEqual([[ada.botId, 'on'], [bo.botId, 'on']].sort());
    // the computer's own screen saw none of it, and nobody holds it
    expect(st.screenThreadId).toBeUndefined();
  });

  it('holds only the screen someone took control of', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const c = await start(world, fakeHost());
    const ada = botWithThread(c, 'Ada');
    const bo = botWithThread(c, 'Bo');
    await act(c, ada.threadId, 'a');
    await act(c, bo.threadId, 'b');
    const adaScreen = c.services.screens.get(ada.botId)!;
    adaScreen.takeControl({ key: 'vnc:1', name: 'Sam', via: 'desktop' });
    expect(c.services.computer.status().screens?.find((x) => x.botId === ada.botId)?.control).toMatchObject({ name: 'Sam' });
    const held = act(c, ada.threadId, 'c');
    await until(() => !!c.services.computer.status().screens?.find((x) => x.botId === ada.botId)?.waits?.length);
    // Bo's screen is its own: no wait
    expect((await act(c, bo.threadId, 'd')).text).not.toMatch(/Waited/);
    adaScreen.releaseControl('vnc:1');
    expect((await held).text).toMatch(/Waited \d+ s while Sam had control/);
  });

  it('gives every bot a screen of its own, however many there are', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 100 };
    const host = fakeHost();
    const c = await start(world, host);
    const bots = Array.from({ length: 12 }, (_, i) => botWithThread(c, 'Bot ' + i));
    await Promise.all(bots.map((b, i) => act(c, b.threadId, String(i))));
    expect(world.most).toBe(12);
    expect(world.acts.map((x) => x.screen).sort()).toEqual(bots.map((b) => b.botId).sort());
    expect(host.closed).toEqual([]);
    expect(c.services.computer.status().screens?.filter((x) => x.state === 'on')).toHaveLength(12);
  });

  it('a screen that can’t start leaves its bot on the computer’s own screen for that turn, then tries again', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const host = fakeHost();
    const c = await start(world, host);
    const ada = botWithThread(c, 'Ada');
    host.failing.add(ada.botId);
    const r = await act(c, ada.threadId, 'a');
    expect(r.ok).toBe(true);
    expect(world.acts.map((x) => x.screen)).toEqual(['shared']);
    expect(c.services.computer.status().screenThreadId).toBe(ada.threadId);
    // the rest of the turn stays where its windows are, even once a screen could start
    host.failing.clear();
    await act(c, ada.threadId, 'b');
    expect(world.acts.at(-1)!.screen).toBe('shared');
    endTurn(c, ada.threadId);
    await act(c, ada.threadId, 'c');
    expect(world.acts.at(-1)!.screen).toBe(ada.botId);
    expect(c.services.computer.status().screens).toEqual([expect.objectContaining({ botId: ada.botId, state: 'on' })]);
  });

  it('hears from outside that the turn of a chat that runs elsewhere is over: a step that waits for the person stops, and the screen may sleep', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const c = await start(world, fakeHost());
    const ada = botWithThread(c, 'Ada');
    const { screens } = c.services;
    await act(c, ada.threadId, 'a');
    const mine = screens.get(ada.botId)!;
    mine.takeControl({ key: 'vnc:1', name: 'Sam', via: 'desktop' });
    const held = act(c, ada.threadId, 'b').then(() => 'done', (e: Error) => e.message);
    await until(() => !!mine.status().waits?.length);
    screens.turnEnded(ada.threadId);
    expect(await held).toBe('Stopped: the turn ended.');
    expect(world.acts).toHaveLength(1);
    mine.releaseControl('vnc:1');
    screens.sleepMs = 1000;
    await screens.sweep(Date.now() + 5000);
    expect(screens.get(ada.botId)).toBeUndefined();
  });

  it('sleeps a screen unused for a while (not while watched), and wakes it with the next step', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const host = fakeHost();
    const c = await start(world, host);
    const ada = botWithThread(c, 'Ada');
    await act(c, ada.threadId, 'a');
    endTurn(c, ada.threadId);
    const screens = c.services.screens;
    screens.sleepMs = 1000;
    host.watching.add(ada.botId);
    await screens.sweep(Date.now() + 5000);
    expect(screens.get(ada.botId)).toBeDefined();
    host.watching.clear();
    await screens.sweep(Date.now() + 10_000);
    expect(screens.get(ada.botId)).toBeUndefined();
    expect(c.services.computer.status().screens).toEqual([{ botId: ada.botId, state: 'asleep', busy: false }]);
    await act(c, ada.threadId, 'b');
    expect(world.acts.at(-1)!.screen).toBe(ada.botId);
    expect(host.opened).toEqual([ada.botId, ada.botId]);
  });

  it('removes a deleted bot’s screen for good', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const host = fakeHost();
    const c = await start(world, host);
    const ada = botWithThread(c, 'Ada');
    await act(c, ada.threadId, 'a');
    await c.services.bots.delete(ada.botId, false);
    await until(() => host.closed.some((x) => x.forget));
    expect(host.closed).toEqual([{ botId: ada.botId, forget: true }]);
    expect(c.services.computer.status().screens).toEqual([]);
  });

  it('keeps one screen where the computer offers none (a Mac)', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const c = await start(world);
    const ada = botWithThread(c, 'Ada');
    await act(c, ada.threadId, 'a');
    expect(world.acts.map((x) => x.screen)).toEqual(['shared']);
    expect(c.services.computer.status().screens).toBeUndefined();
  });
});

/** a bot's screen as live view reads it: a new picture per `change()`, named for its bot */
function botScreenSource(botId: string): ScreenSource & { change: () => void; stopped: number } {
  let seq = 0;
  const src = {
    stopped: 0,
    change: () => { seq += 1; },
    frame: async (o: { after: number }) => (seq <= o.after
      ? { unchanged: true, seq, bounds: { x: 0, y: 0, width: 1440, height: 900 } }
      : { seq, image_base64: `${botId}-pic${seq}`, width: 1024, height: 640, bounds: { x: 0, y: 0, width: 1440, height: 900 } }),
    stop: () => { src.stopped += 1; },
  };
  return src;
}

describe('watching a bot’s own screen (live view)', () => {
  function watcher(id: number, got: string[]) {
    return { id, route: 'cloud' as const, send: (e: string, f: unknown) => { if (e === 'computer.live') got.push((f as { data: string }).data); } };
  }

  it('shows that screen alone, and the watcher’s hand and Take control are that screen’s', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const sources = new Map<string, ReturnType<typeof botScreenSource>>();
    const c = await start(world, fakeHost(), { botLiveScreen: (botId) => { const s = botScreenSource(botId); s.change(); sources.set(botId, s); return s; } });
    const ada = botWithThread(c, 'Ada');
    const screens = c.services.screens;
    expect(screens.watchable).toBe(true);
    const got: string[] = [];
    const r = await screens.watch(watcher(1, got), ada.botId);
    expect(r).toMatchObject({ ok: true, live: true, screenBot: ada.botId, screen: { width: 1440, height: 900 } });
    await until(() => got.length > 0);
    expect(got[0]).toBe(`${ada.botId}-pic1`);
    const own = screens.watchedBy(1)!;
    expect(own.botId).toBe(ada.botId);
    // view-only until it takes control of that screen
    await expect(own.view.input({ kind: 'type', text: 'hi' } as never, 1)).rejects.toThrow(/take control/);
    own.computer!.takeControl({ key: controlKey(1), name: 'Sam’s iPhone', via: 'live' });
    await own.view.input({ kind: 'type', text: 'hi' } as never, 1);
    expect(world.acts.at(-1)).toEqual({ screen: ada.botId, a: { type: 'type', text: 'hi' } });
    // the computer's own screen is nobody's
    expect(c.services.computer.control.current()).toBeNull();
    // watched, it doesn't sleep
    screens.sleepMs = 1;
    own.computer!.releaseControl(controlKey(1));
    await screens.sweep(Date.now() + 5000);
    expect(screens.get(ada.botId)).toBeDefined();
    // leaving lets go of its control and its pictures
    own.computer!.takeControl({ key: controlKey(1), name: 'Sam’s iPhone', via: 'live' });
    screens.dropWatcher(1);
    expect(screens.watchedBy(1)).toBeUndefined();
    expect(own.computer!.control.current()).toBeNull();
    await until(() => sources.get(ada.botId)!.stopped === 1);
    expect(screens.watcherCount()).toBe(0);
  });

  it('moving to another bot’s screen leaves the first, and a sleeping screen starts for its watcher', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const host = fakeHost();
    const sources = new Map<string, ReturnType<typeof botScreenSource>>();
    const c = await start(world, host, { botLiveScreen: (botId) => { const s = botScreenSource(botId); s.change(); sources.set(botId, s); return s; } });
    const ada = botWithThread(c, 'Ada');
    const bo = botWithThread(c, 'Bo');
    const screens = c.services.screens;
    const got: string[] = [];
    await screens.watch(watcher(1, got), ada.botId);
    await screens.watch(watcher(1, got), bo.botId);
    await until(() => got.some((g) => g.startsWith(bo.botId)));
    expect(screens.watchedBy(1)!.botId).toBe(bo.botId);
    await until(() => sources.get(ada.botId)!.stopped === 1);
    // nobody had used Bo's screen: watching started it
    expect(host.opened).toEqual([ada.botId, bo.botId]);
  });

  it('refuses a screen that can’t start, in words for the device', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const host = fakeHost();
    const c = await start(world, host, { botLiveScreen: () => botScreenSource('x') });
    const ada = botWithThread(c, 'Ada');
    host.failing.add(ada.botId);
    await expect(c.services.screens.watch(watcher(1, []), ada.botId)).rejects.toThrow(/couldn’t start/);
    expect(c.services.screens.watchedBy(1)).toBeUndefined();
  });

  it('a device asks for it over the wire: pictures, Take control and input reach that screen, and leaving lets go', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const c = await start(world, fakeHost(), { botLiveScreen: (botId) => { const s = botScreenSource(botId); s.change(); return s; } });
    const ada = botWithThread(c, 'Ada');
    const phone = new GatewayClient({ baseUrl: `http://127.0.0.1:${c.gateway.port}`, token: c.ownerToken, device: { id: 'phone', name: 'Sam’s iPhone', platform: 'ios' }, WebSocketImpl: WebSocket as unknown as typeof globalThis.WebSocket, callTimeoutMs: 10_000 });
    await new Promise<void>((resolve) => { const off = phone.onState((s) => { if (s === 'connected') { off(); resolve(); } }); phone.connect(); });
    try {
      const pics: string[] = [];
      phone.on('computer.live', (f) => { pics.push(f.data); });
      const r = await phone.call('computer.watch', { on: true, screen: ada.botId });
      expect(r.screenBot).toBe(ada.botId);
      await until(() => pics.length > 0);
      expect(pics[0]).toBe(`${ada.botId}-pic1`);
      const ctl = await phone.call('computer.control', { on: true });
      expect(ctl.mine).toBe(true);
      expect(c.services.screens.get(ada.botId)!.control.current()).toMatchObject({ via: 'live' });
      expect(c.services.computer.control.current()).toBeNull();
      await phone.call('computer.liveInput', { kind: 'type', text: 'hello' } as never);
      expect(world.acts.at(-1)).toEqual({ screen: ada.botId, a: { type: 'type', text: 'hello' } });
      await phone.call('computer.watch', { on: false });
      expect(c.services.screens.get(ada.botId)!.control.current()).toBeNull();
      expect(c.services.screens.watcherCount()).toBe(0);
      // a watch with no bot named is the computer's own screen, as ever
      const plain = await phone.call('computer.watch', { on: true });
      expect(plain.screenBot).toBeUndefined();
    } finally {
      phone.close();
    }
  });

  it('can’t be watched where the host can’t read bots’ screens, or bots have none', async () => {
    const world: World = { acts: [], inFlight: 0, most: 0, hold: 0 };
    const c = await start(world, fakeHost());
    expect(c.services.screens.watchable).toBe(false);
    await c.stop();
    core = undefined;
    const mac = await start(world, undefined, { botLiveScreen: () => botScreenSource('x') });
    expect(mac.services.screens.watchable).toBe(false);
  });
});
