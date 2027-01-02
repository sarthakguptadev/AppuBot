/**
 * The account's brain over its gateway as the window's cloud computer (cloudClient.ts' third client, brain/brainWire.ts):
 * where the account says the gateway answers (`CloudAccountView.brainWire`), the cloud slot is the computer's own
 * gateway client over a plain socket opened with a ticket from the Mac's core; its hello fills the window like a
 * computer's, its files come back as blobs through the core, and its saved copy is kept as a computer's is. Without
 * the gateway, the brain's own frames go on as before and no ticket is asked for.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROTOCOL_VERSION } from '@appubot/protocol';

(globalThis as { document?: unknown }).document ??= { visibilityState: 'visible', hasFocus: () => true, addEventListener() {}, removeEventListener() {} };

const localCalls: { method: string; params: unknown }[] = [];
const wireAsks: Record<string, unknown>[] = [];
const loads: boolean[] = [];
const brainViews: unknown[] = [];
/** how the account says today's computer is reached */
let connection: unknown = null;
/** the cloud's saved copy on disk */
let savedCopy: { data: string } | null = null;
let fileAnswer: { status: number; code: string } | null = null;
let ticketAnswer: Record<string, unknown> = { url: 'wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b', expiresAt: 1, deviceId: 'dev_mac1' };

vi.mock('../../lib/native', () => ({
  native: () => ({
    version: '9.9.9',
    brainWire: async (req: Record<string, unknown>) => {
      wireAsks.push(req);
      if (req.op === 'ticket') return ticketAnswer;
      if (req.op === 'fetch' && fileAnswer) return { status: fileAnswer.status, type: 'application/json', bytes: new TextEncoder().encode(JSON.stringify({ error: { code: fileAnswer.code } })) };
      if (req.op === 'fetch') return { status: 200, type: 'image/png', bytes: new Uint8Array([137, 80, 78, 71]) };
      return { error: { code: 'bad_request', message: 'no' } };
    },
  }),
}));
vi.mock('../../lib/macName', () => ({ macName: () => 'Test Mac' }));
vi.mock('../../lib/gateway', async (orig) => {
  const real = await orig<typeof import('../../lib/gateway')>();
  return {
    ...real,
    localGateway: () => ({
      state: 'connected', snapshot: null,
      call: async (method: string, params: unknown) => {
        localCalls.push({ method, params });
        if (method === 'cloudAccount.cacheGet') return savedCopy;
        if (method === 'cloudAccount.cacheSet') return { ok: true };
        if (method === 'brain.view') return brainViews.shift() ?? { on: false, link: 'idle', status: null, bots: [], chats: [], tasks: [], turns: {} };
        return {};
      },
      onAny: () => () => undefined, onState: () => () => undefined,
      close() {}, connect() {},
    }),
  };
});
vi.mock('./cloudAccount', async (orig) => {
  const real = await orig<typeof import('./cloudAccount')>();
  return { ...real, loadCloud: async (refresh?: boolean) => { loads.push(refresh === true); return real.useCloud.getState().view; }, cloudConnection: async () => connection, pairCloud: async () => false };
});

const helloBot = { id: 'b1', name: 'Ada', providerId: 'appubot', shape: 'circle', color: '#000', workspace: '', effort: 'medium', fast: false, computerUse: false, pinned: false, appsOff: [], autoApprove: false };

/** the brain's socket, played by the test */
class FakeSocket {
  static all: FakeSocket[] = [];
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  onopen: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;
  constructor(readonly url: string) { FakeSocket.all.push(this); queueMicrotask(() => { this.readyState = 1; this.onopen?.({}); }); }
  send(d: string) { if (d === 'ping') { queueMicrotask(() => this.onmessage?.({ data: 'pong' })); return; } this.sent.push(JSON.parse(d) as Record<string, unknown>); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({ code: 1000, reason: '' }); }
  hello(threads: unknown[] = []) {
    this.onmessage?.({ data: JSON.stringify({
      type: 'hello', ok: true, serverVersion: 'cloud', protocolVersion: PROTOCOL_VERSION, deviceId: 'dev_mac1', role: 'owner', seq: 3, bootId: 'b', features: ['batch', 'brain'],
      snapshot: { bots: [helloBot], threads, providers: [], pendingPermissions: [], computer: { backend: 'none', available: false, permissions: { accessibility: false, screenRecording: false } }, settings: {}, system: { version: 'cloud', hostName: 'AppuBot Cloud' }, devices: [], routines: [], channels: [], skills: [] },
    }) });
  }
}
(globalThis as { WebSocket?: unknown }).WebSocket = FakeSocket;

import { resetSaid, useSaid } from '../../lib/said';
import { getState, setState } from '../../lib/store';
import { activeComputer, gateway } from '../../lib/gateway';
import { whileCarrying, cloudClientReady, cloudFileBlob, forgetCloud, networkChanged, reopenLastComputer, setCloudClientFactory, watchCloudCopies, switchComputer, useCloudLink } from './cloudClient';
import { closeBrainEarly, openBrainEarly } from './brainEarly';
import { serializeComputer } from './cloudCacheData';
import { useCloud } from './cloudAccount';
import { botsHomeNow } from './oneList';
import { useBrain } from '../brain/brainStore';
import { useNetwork } from '../../lib/connectionQuiet';
import { fileBytes } from './remoteFiles';
import { applyEvent } from '../../lib/events';
import { enqueueSend, failWaiting, resetOutbox, useOutbox } from '../../lib/outbox';
import { drafts } from '../chat/drafts';
import '../../lib/actions';
import { useDeletedFiles } from '../../lib/deletedFiles';

const tick = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  localCalls.length = 0;
  wireAsks.length = 0;
  FakeSocket.all.length = 0;
  setState({ hydrated: true, conn: 'connected', bots: [], threads: [], convo: {}, convoLru: [], selectedBotId: null, selectedThreadId: null, threadPick: {} });
});
afterEach(() => { forgetCloud(); });

describe('the brain over its gateway as the window’s cloud computer', () => {
  it('the gateway answering: the cloud slot is the gateway client on a plain socket with the core’s ticket, filled by its hello', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    await switchComputer('cloud');
    expect(activeComputer()).toBe('cloud');
    await tick();
    await tick();
    expect(wireAsks[0]).toEqual({ op: 'ticket' });
    const ws = FakeSocket.all.at(-1)!;
    expect(ws.url).toBe('wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b');
    // the id the core pairs this Mac as, this computer's name, and the app's version
    expect(ws.sent[0]).toMatchObject({ type: 'connect', device: { id: 'dev_mac1', name: 'Test Mac', platform: 'desktop', appVersion: '9.9.9' } });
    ws.hello();
    await tick();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', ready: true, conn: 'connected' });
    expect(getState().bots.map((b) => b.name)).toEqual(['Ada']);
    expect(gateway().serverFeatures).toContain('brain');
    // never the brain's own frames
    expect(localCalls.some((c) => c.method.startsWith('brain.'))).toBe(false);
  });

  it('told the person is here, a free week that hadn’t begun is read again until it has', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    const ahead = { on: true, link: 'idle', status: { enabled: true, plan: 'free', caps: { cloudEndsAt: null } }, bots: [], chats: [], tasks: [], turns: {} };
    useBrain.setState({ view: ahead as never });
    brainViews.push(ahead, { ...ahead, status: { ...ahead.status, caps: { cloudEndsAt: 1_799_402_531_645 } } });
    await switchComputer('cloud');
    await tick(); await tick();
    const ws = FakeSocket.all.at(-1)!;
    ws.hello();
    const sent = () => ws.sent.flatMap((f) => (f.type === 'batch' ? f.items as Record<string, unknown>[] : [f]));
    await vi.waitFor(() => expect(sent().some((f) => f.method === 'devices.presence')).toBe(true));
    const reads = () => localCalls.filter((c) => c.method === 'brain.view');
    expect(reads()).toEqual([]);
    const said = sent().find((f) => f.method === 'devices.presence')!;
    ws.onmessage?.({ data: JSON.stringify({ type: 'res', id: said.id, ok: true, result: { ok: true } }) });
    await vi.waitFor(() => expect(botsHomeNow()).toBe('account'), { timeout: 4_000 });
    expect(reads()).toEqual([{ method: 'brain.view', params: { refresh: true } }, { method: 'brain.view', params: { refresh: true } }]);
  });

  it('a launch that last ended on it waits for the gateway’s answer, rather than showing this computer first', async () => {
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => (k === 'appubot:lastComputer' ? 'cloud' : null), setItem() {}, removeItem() {} };
    useCloudLink.setState({ placing: true });
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true } as never, supported: true });
    const launched = reopenLastComputer();
    await tick(); await tick();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'local', placing: true });
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never });
    await launched;
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', placing: false });
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it('connected before it was on screen (bots brought there): what it holds now is asked again', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    const ready = cloudClientReady();
    await tick(); await tick();
    FakeSocket.all.at(-1)!.hello();
    await ready;
    expect(FakeSocket.all).toHaveLength(1);
    await switchComputer('cloud');
    expect(getState().bots.map((b) => b.name)).toEqual(['Ada']);
    await tick(); await tick();
    expect(FakeSocket.all).toHaveLength(2);
    FakeSocket.all.at(-1)!.hello();
    await tick();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', ready: true, conn: 'connected' });
  });

  describe('the network going and coming back', () => {
    const connected = async () => {
      useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
      await switchComputer('cloud');
      await tick(); await tick();
      const ws = FakeSocket.all.at(-1)!;
      ws.hello();
      await tick();
      return ws;
    };
    afterEach(() => { useNetwork.setState({ gone: false }); vi.useRealTimers(); });

    it('gone: a socket that gives no sign of life is dropped within seconds, and the window says it isn’t connected', async () => {
      const ws = await connected();
      vi.useFakeTimers();
      networkChanged(true);
      await vi.advanceTimersByTimeAsync(10);
      expect(ws.sent.at(-1)).toMatchObject({ method: 'system.ping' });
      expect(useCloudLink.getState().conn).toBe('connected');
      await vi.advanceTimersByTimeAsync(2600);
      expect(ws.readyState).toBe(3);
      expect(useCloudLink.getState().conn).not.toBe('connected');
      expect(useNetwork.getState().gone).toBe(true);
    });

    it('said to be gone, but the cloud answers: the connection stays', async () => {
      const ws = await connected();
      vi.useFakeTimers();
      networkChanged(true);
      await vi.advanceTimersByTimeAsync(10);
      ws.onmessage?.({ data: JSON.stringify({ type: 'res', id: ws.sent.at(-1)!.id, ok: true, result: { pong: true, ts: 1 } }) });
      await vi.advanceTimersByTimeAsync(5000);
      expect(useCloudLink.getState().conn).toBe('connected');
      expect(FakeSocket.all.at(-1)).toBe(ws);
    });

    it('back: the next try is now, not once the wait is over', async () => {
      const ws = await connected();
      vi.useFakeTimers();
      ws.onclose?.({ code: 1006, reason: '' });
      await vi.advanceTimersByTimeAsync(10);
      expect(useCloudLink.getState().conn).toBe('reconnecting');
      const before = FakeSocket.all.length;
      networkChanged(false);
      await vi.advanceTimersByTimeAsync(10);
      expect(FakeSocket.all.length).toBe(before + 1);
    });
  });

  it('its files come back as blobs through the core, never a URL with a session on it', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    await switchComputer('cloud');
    await tick(); await tick();
    FakeSocket.all.at(-1)!.hello();
    const g = gateway();
    expect(g.fileUrl('/files/f_1')).toBe('');
    await vi.waitFor(() => expect(g.fileUrl('/files/f_1')).toMatch(/^blob:/));
    expect(wireAsks).toContainEqual(expect.objectContaining({ op: 'fetch', path: '/files/f_1', method: 'GET' }));
    const blob = await cloudFileBlob(g, { id: 'f_2', name: 'a.png' });
    expect(blob.size).toBe(4);
    expect(wireAsks).toContainEqual(expect.objectContaining({ op: 'fetch', path: '/files/f_2?download=1' }));
  });

  it('a file in its chats is read from its gateway, a shared plan’s from that plan’s, with no pairing', async () => {
    const file = (id: string) => ({ id, name: 'Page.jpg', url: `/files/${id}`, size: 4 });
    useCloud.setState({ view: { ...shared, brain: true, brainWire: true } as never, supported: true });
    for (const [team, id] of [[undefined, 'f_own'], ['acc_sam', 'f_sam']] as const) {
      await switchComputer('cloud', team);
      await tick(); await tick();
      FakeSocket.all.at(-1)!.hello();
      expect([...await fileBytes(file(id))]).toEqual([137, 80, 78, 71]);
      expect(wireAsks).toContainEqual({ op: 'fetch', ...(team ? { account: team } : {}), path: `/files/${id}?download=1`, method: 'GET' });
    }
  });

  it('a file it says was deleted is known as that cloud’s deleted one; one that only can’t be had is not', async () => {
    useCloud.setState({ view: { ...shared, brain: true, brainWire: true } as never, supported: true });
    await switchComputer('cloud', 'acc_sam');
    await tick(); await tick();
    FakeSocket.all.at(-1)!.hello();
    await tick();
    const known = () => [...useDeletedFiles.getState().files];
    const ask = async (id: string, status: number, code: string) => { fileAnswer = { status, code }; await expect(fileBytes({ id, name: 'a.png', url: `/files/${id}` })).rejects.toThrow(); };
    await ask('f_soon', 404, 'not_found');
    await ask('f_shut', 403, 'forbidden');
    await ask('f_down', 502, 'internal');
    expect(known()).toEqual([]);
    await ask('f_gone', 404, 'deleted');
    await expect(cloudFileBlob(gateway(), { id: 'f_page', name: 'a.html' })).rejects.toThrow();
    applyEvent('files.deleted', { ids: ['f_told', 'f_gone'] });
    expect(known()).toEqual(['team-acc_sam:f_gone', 'team-acc_sam:f_page', 'team-acc_sam:f_told']);
    fileAnswer = null;
  });

  it('its copy is saved as a computer’s is when the window leaves it', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    await switchComputer('cloud');
    expect(localCalls.some((c) => c.method === 'cloudAccount.cacheGet')).toBe(true);
    await tick(); await tick();
    FakeSocket.all.at(-1)!.hello();
    await tick();
    await switchComputer('local');
    expect(localCalls.some((c) => c.method === 'cloudAccount.cacheSet')).toBe(true);
  });

  it('a ticket refused (the free week over) stops the client with the backend’s words, not a retry loop', async () => {
    ticketAnswer = { error: { code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' } };
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    await switchComputer('cloud');
    await tick(); await tick();
    expect(useCloudLink.getState().conn).toBe('unauthorized');
    expect(useCloudLink.getState().error).toBe('Choose a plan to keep your bots running in the cloud.');
    expect(FakeSocket.all).toHaveLength(0);
    ticketAnswer = { url: 'wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b', expiresAt: 1, deviceId: 'dev_mac1' };
  });

  it('its payment on hold: it still comes on screen, asks once, and connects by itself when the plan is back', async () => {
    const account = (status: string) => ({ id: 'acc', email: 'a@b.c', status: status === 'on_hold' ? 'on_hold' : 'active', subscription: { status, plan: 'pro' } });
    ticketAnswer = { error: { code: 'brain_off', message: 'The cloud brain isn’t on.' } };
    useCloud.setState({ view: { signedIn: true, paired: false, readAt: 1, account: account('on_hold'), computer: { state: 'none', noticeSeq: 0 } } as never, supported: true });
    await switchComputer('cloud');
    expect(useCloudLink.getState().computer).toBe('cloud');
    await tick(); await tick();
    expect(useCloudLink.getState()).toMatchObject({ conn: 'unauthorized', ready: false });
    expect(wireAsks.filter((a) => a.op === 'ticket')).toHaveLength(1);
    ticketAnswer = { url: 'wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b', expiresAt: 1, deviceId: 'dev_mac1' };
    useCloud.setState({ view: { signedIn: true, paired: false, readAt: 2, account: account('active'), computer: { state: 'none', noticeSeq: 0 }, brain: true, brainWire: true } as never });
    await tick(); await tick();
    FakeSocket.all.at(-1)!.hello();
    await tick();
    expect(useCloudLink.getState()).toMatchObject({ ready: true, conn: 'connected' });
  });

  const shared = { signedIn: true, paired: false, readAt: 1, teams: [{ team: { id: 'acc_sam', name: 'Sam' }, computer: { state: 'stopped', noticeSeq: 0 }, paired: true, brain: true }] };

  describe('the first time it is on screen here', () => {
    const own = { signedIn: true, paired: false, brain: true, brainWire: true };
    const kept = new Map<string, string>();
    const before = (globalThis as { localStorage?: unknown }).localStorage;
    beforeEach(() => {
      kept.clear();
      (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
      setState({ modal: null });
    });
    afterEach(() => { (globalThis as { localStorage?: unknown }).localStorage = before; setState({ modal: null }); });

    it('nothing is said about the person’s own: their bots are one list (what is offered is features/bring/offer.ts)', async () => {
      useCloud.setState({ view: own as never, supported: true });
      setState({ bots: [{ id: 'bot_ada', name: 'Ada' }] as never });
      await switchComputer('cloud');
      expect(getState().modal).toBeNull();
    });

    it('nor to an account that still has one of today’s computers, before its new cloud has answered either', async () => {
      const old = { ...own, account: { id: 'acc', status: 'active', subscription: { status: 'active', plan: 'pro' } }, computer: { state: 'running', noticeSeq: 0, computer: { id: 'vm', region: 'us', publicUrl: 'https://x.agent37.app', hostName: 'Old', recentWakes: [] } } };
      for (const brainWire of [true, undefined]) {
        kept.clear();
        useCloud.setState({ view: { ...old, brainWire } as never, supported: true });
        await switchComputer('cloud').catch(() => undefined);
        expect(getState().modal).toBeNull();
        forgetCloud();
      }
    });

    it('a shared plan’s is welcomed by its name, on its own', async () => {
      useCloud.setState({ view: { ...shared, ...own } as never, supported: true });
      await switchComputer('cloud');
      setState({ modal: null });
      await switchComputer('cloud', 'acc_sam');
      expect(getState().modal).toEqual({ kind: 'cloud-welcome', teamName: 'Sam' });
    });
  });

  it('bots are carried over a connection of its own, which the cloud coming on screen doesn’t cut', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });
    const open = setInterval(() => { for (const ws of FakeSocket.all) if (ws.readyState === 1 && ws.sent.some((m) => m.type === 'connect') && !('said' in ws)) { Object.assign(ws, { said: true }); ws.hello(); } }, 1);
    try {
      await whileCarrying(async () => {
        const client = await cloudClientReady();
        const own = FakeSocket.all.at(-1)!;
        await switchComputer('cloud');
        await tick();
        expect(await cloudClientReady()).toBe(client);
        expect([own.readyState, client.state]).toEqual([1, 'connected']);
      });
      expect(FakeSocket.all.filter((ws) => ws.readyState === 1)).toHaveLength(1);
    } finally { clearInterval(open); }
  });

  it('a shared plan’s cloud: a ticket and files naming its account, no pairing, kept under its own copy', async () => {
    useCloud.setState({ view: shared as never, supported: true });
    await switchComputer('cloud', 'acc_sam');
    await tick(); await tick();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: 'acc_sam' });
    expect(wireAsks[0]).toEqual({ op: 'ticket', account: 'acc_sam' });
    FakeSocket.all.at(-1)!.hello();
    await tick();
    expect(getState().bots.map((b) => b.name)).toEqual(['Ada']);
    await cloudFileBlob(gateway(), { id: 'f_2', name: 'a.png' });
    expect(wireAsks).toContainEqual(expect.objectContaining({ op: 'fetch', account: 'acc_sam', path: '/files/f_2?download=1' }));
    // its computer on demand is asked for by its account, and its credits over its own connection
    expect(localCalls).toContainEqual({ method: 'cloudAccount.sandbox', params: { team: 'acc_sam' } });
    expect(localCalls.some((c) => c.method === 'cloudAccount.credits')).toBe(false);
    expect(FakeSocket.all.at(-1)!.sent).toContainEqual(expect.objectContaining({ method: 'credits.get' }));
    await switchComputer('local');
    expect(localCalls).toContainEqual({ method: 'cloudAccount.cacheSet', params: expect.objectContaining({ team: 'acc_sam' }) });
  });

  it('the person’s own cloud and a shared plan’s are two: each switch opens a socket with its own ticket', async () => {
    useCloud.setState({ view: { ...shared, brain: true, brainWire: true } as never, supported: true });
    await switchComputer('cloud', 'acc_sam');
    await tick(); await tick();
    await switchComputer('cloud');
    await tick(); await tick();
    expect(wireAsks.filter((a) => a.op === 'ticket')).toEqual([{ op: 'ticket', account: 'acc_sam' }, { op: 'ticket' }]);
    expect(useCloudLink.getState().team).toBeUndefined();
    expect(FakeSocket.all[0]!.readyState).toBe(3);
  });

  it('taken off the plan while its cloud is on screen: the account is asked why, it is said, and the window goes back', async () => {
    useCloud.setState({ view: shared as never, supported: true, busy: {} });
    await switchComputer('cloud', 'acc_sam');
    await tick(); await tick();
    FakeSocket.all.at(-1)!.hello();
    await tick();
    const off = watchCloudCopies();
    loads.length = 0;
    resetSaid();
    FakeSocket.all.at(-1)!.onmessage?.({ data: JSON.stringify({ type: 'hello', ok: false, code: 'revoked', error: 'You’re no longer on this account.' }) });
    await tick();
    expect(loads).toEqual([true]);
    useCloud.setState({ view: { signedIn: true, paired: false, readAt: 2, teams: [] } as never });
    await tick();
    expect(activeComputer()).toBe('local');
    expect(useSaid.getState().list.map((x) => x.title)).toEqual(['You no longer have access to Sam Cloud Computer']);
    // its payment failed or its plan ended (still listed, its bots no longer in the cloud): back too, and that is what is said
    for (const [readAt, status, said] of [[3, 'on_hold', 'Sam Cloud Computer is paused: its payment didn’t go through'], [4, 'ended', 'The plan of Sam Cloud Computer has ended']] as const) {
      resetSaid();
      useCloud.setState({ view: shared as never });
      await switchComputer('cloud', 'acc_sam');
      await tick(); await tick();
      useCloud.setState({ view: { ...shared, readAt, teams: [{ ...shared.teams[0], team: { ...shared.teams[0]!.team, status }, brain: undefined }] } as never });
      await tick();
      expect(activeComputer()).toBe('local');
      expect(useSaid.getState().list.map((x) => x.title)).toEqual([said]);
    }
    // with a plan of their own: on to its cloud
    const own = { ...shared, brain: true, brainWire: true, account: { id: 'acc', email: 'a@b.co', createdAt: 0, signupsOpen: true, subscription: { status: 'active', plan: 'pro' } } };
    useCloud.setState({ view: own as never });
    await switchComputer('cloud', 'acc_sam');
    await tick(); await tick();
    useCloud.setState({ view: { ...own, readAt: 5, teams: [] } as never });
    await tick(); await tick();
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined });
    off();
  });

  describe('the person’s computer moved to the new cloud', () => {
    const account = { id: 'acc', email: 'a@b.co', createdAt: 0, signupsOpen: true, status: 'active', subscription: { status: 'active', plan: 'starter' } };
    const before = { signedIn: true, paired: true, readAt: 1, account, computer: { state: 'running', noticeSeq: 0, computer: { id: 'vm_1' } } };
    const after = { signedIn: true, paired: true, account, computer: { state: 'none', noticeSeq: 0 }, brain: true, brainWire: true };
    const chat = (id: string, createdAt: number) => ({ id, botId: 'b1', title: 'Ada', status: 'idle', source: 'desktop', createdAt, updatedAt: 5, lastActiveAt: 5, models: [], modes: [], efforts: [], cwd: '', providerId: 'appubot' });
    const sent = (ws: FakeSocket) => ws.sent.flatMap((f) => (f.type === 'batch' ? f.items as Record<string, unknown>[] : [f])).filter((f) => f.method === 'chat.send').map((f) => f.params as Record<string, unknown>);
    /** today's computer: it stops answering once it has moved */
    const oldComputer = () => {
      const states: ((s: string) => void)[] = [], any: ((e: string, p: unknown) => void)[] = [];
      const snapshot = { bots: [helloBot], threads: [chat('old_1', 1), chat('old_2', 2)], providers: [], pendingPermissions: [], devices: [], settings: {}, system: {}, skills: [], routines: [], channels: [] };
      const c = {
        state: 'idle', snapshot, call: async () => ({}), onAny: (f: (e: string, p: unknown) => void) => { any.push(f); return () => undefined; }, onState: (f: (s: string) => void) => { states.push(f); return () => undefined; },
        say(s: string) { c.state = s; for (const f of states) f(s); }, connect() { c.say('connected'); for (const f of any) f('hello', snapshot); }, close() { c.say('closed'); },
      };
      return c;
    };
    const arrives = async () => {
      await vi.waitFor(() => expect(wireAsks).toEqual([{ op: 'ticket' }]));
      await tick(); await tick();
      const ws = FakeSocket.all.at(-1)!;
      ws.hello([chat('new_1', 1), chat('new_2', 2)]);
      await tick();
      return ws;
    };
    beforeEach(() => { connection = { publicUrl: 'https://old.example', token: 't', key: 'k', deviceId: 'dev_mac1' }; });
    afterEach(() => { connection = null; savedCopy = null; setCloudClientFactory(null); resetOutbox(); });

    it('while it is on screen: the window goes over to it by itself, on the same chat, and what was typed meanwhile goes out there', async () => {
      const old = oldComputer();
      setCloudClientFactory(() => old as never);
      useCloud.setState({ view: before as never, supported: true, busy: {} });
      await switchComputer('cloud');
      setState({ selectedBotId: 'b1', selectedThreadId: 'old_2', threadPick: { b1: 'old_2' } });
      const off = watchCloudCopies();
      old.say('reconnecting');
      enqueueSend({ botId: 'b1', threadId: 'old_1', text: 'and here?', images: [] });
      enqueueSend({ botId: 'b1', threadId: 'old_2', text: 'are you there?', images: [] });
      drafts.set('thread:old_2', 'half a thought');
      expect(wireAsks).toEqual([]);

      useCloud.setState({ view: { ...after, readAt: 2 } as never });
      const ws = await arrives();
      expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined, ready: true, conn: 'connected' });
      expect(old.state).toBe('closed');
      expect(getState()).toMatchObject({ selectedBotId: 'b1', selectedThreadId: 'new_2', threadPick: { b1: 'new_2' } });
      const answered = new Set<unknown>();
      await vi.waitFor(() => {
        for (const f of ws.sent.flatMap((x) => (x.type === 'batch' ? x.items as Record<string, unknown>[] : [x]))) {
          if (f.method !== 'chat.send' || answered.has(f.id)) continue;
          answered.add(f.id);
          const p = f.params as { threadId: string; text: string };
          ws.onmessage?.({ data: JSON.stringify({ type: 'res', id: f.id, ok: true, result: { userMessage: { id: `m_${p.threadId}`, threadId: p.threadId, role: 'user', text: p.text, parts: [], createdAt: 9 }, agentMessageId: `r_${p.threadId}` } }) });
        }
        expect(sent(ws)).toHaveLength(2);
      });
      expect(sent(ws)).toMatchObject([{ botId: 'b1', threadId: 'new_1', text: 'and here?' }, { botId: 'b1', threadId: 'new_2', text: 'are you there?' }]);
      expect([drafts.get('thread:old_2'), drafts.get('thread:new_2')]).toEqual([undefined, 'half a thought']);
      // the account read again opens nothing more
      useCloud.setState({ view: { ...after, readAt: 3 } as never });
      await tick(); await tick();
      expect(wireAsks).toHaveLength(1);
      off();
    });

    it('a message it never took is in the chat there, not sent, with its words', async () => {
      const old = oldComputer();
      setCloudClientFactory(() => old as never);
      useCloud.setState({ view: before as never, supported: true, busy: {} });
      await switchComputer('cloud');
      const off = watchCloudCopies();
      old.say('reconnecting');
      const q = enqueueSend({ botId: 'b1', threadId: 'old_1', text: 'are you there?', images: [] })!;
      failWaiting('no answer', q.key);
      useCloud.setState({ view: { ...after, readAt: 2 } as never });
      const ws = await arrives();
      expect(Object.values(useOutbox.getState().sends)).toMatchObject([{ threadId: 'new_1', state: 'failed', text: 'are you there?' }]);
      expect(getState().convo.new_1?.ids).toContain(q.localId);
      expect(sent(ws)).toEqual([]);
      off();
    });

    /** the new cloud refuses the window: the account's isn't on */
    const refused = async (ws: FakeSocket) => {
      const was = ticketAnswer;
      ticketAnswer = { error: { code: 'brain_off', message: 'off' } };
      ws.close();
      await vi.waitFor(() => expect(useCloudLink.getState().conn).toBe('unauthorized'), { timeout: 4_000 });
      ticketAnswer = was;
    };

    it('taken back to the computer it was on: the window goes back with it, on the same chat, and what was typed meanwhile goes out there', async () => {
      const old = oldComputer();
      const calls: [string, Record<string, unknown>][] = [];
      old.call = (async (m: string, p: Record<string, unknown>) => { calls.push([m, p]); return m === 'chat.send' ? { userMessage: { id: 'm1', threadId: p.threadId, role: 'user', text: p.text, parts: [], createdAt: 9 }, agentMessageId: 'r1' } : {}; }) as never;
      setCloudClientFactory(() => old as never);
      useCloud.setState({ view: { ...after, readAt: 1 } as never, supported: true, busy: {} });
      await switchComputer('cloud');
      const ws = await arrives();
      setState({ selectedBotId: 'b1', selectedThreadId: 'new_2', threadPick: { b1: 'new_2' } });
      const off = watchCloudCopies();
      await refused(ws);
      enqueueSend({ botId: 'b1', threadId: 'new_2', text: 'are you there?', images: [] });
      useCloud.setState({ view: { ...before, readAt: 2 } as never });
      await vi.waitFor(() => expect(old.state).toBe('connected'));
      expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', team: undefined, ready: true });
      expect(getState()).toMatchObject({ selectedBotId: 'b1', selectedThreadId: 'old_2', threadPick: { b1: 'old_2' } });
      await vi.waitFor(() => expect(calls.filter(([m]) => m === 'chat.send').map(([, p]) => p)).toMatchObject([{ threadId: 'old_2', text: 'are you there?' }]));
      off();
    });

    it('in the new cloud, nothing but the account’s own word sends it to a computer', async () => {
      const old = oldComputer();
      let made = 0;
      setCloudClientFactory(() => { made += 1; return old as never; });
      useCloud.setState({ view: { ...after, readAt: 1 } as never, supported: true, busy: {} });
      await switchComputer('cloud');
      const ws = await arrives();
      const off = watchCloudCopies();
      const stays = async (view: object) => { useCloud.setState({ view: view as never }); await tick(); await tick(); expect(made).toBe(0); };
      // the new cloud hasn't refused it, whatever one reading says: connected, and closed while nobody looked
      await stays({ ...before, readAt: 2 });
      ws.close();
      await stays({ ...before, readAt: 2 });
      await tick(); await tick();
      await refused(FakeSocket.all.at(-1)!);
      // the backend out of reach: what it said last, with the error; or nothing read yet
      await stays({ ...after, readAt: 2, error: 'no answer' });
      await stays({ ...before, readAt: 2, error: 'no answer' });
      await stays({ ...before, readAt: undefined });
      // the new cloud not said, and no computer to go to: one who never had one, or whose own moved away
      await stays({ ...after, readAt: 3, brain: undefined, brainWire: undefined });
      // the gateway not answering while the new cloud is on, and a plan on hold
      await stays({ ...before, readAt: 4, brain: true });
      await stays({ ...before, readAt: 5, brainHeld: true });
      expect(old.state).toBe('idle');
      off();
    });

    it('on a computer, never in the new cloud: reading the account changes nothing', async () => {
      const old = oldComputer();
      let made = 0;
      setCloudClientFactory(() => { made += 1; return old as never; });
      useCloud.setState({ view: before as never, supported: true, busy: {} });
      await switchComputer('cloud');
      const off = watchCloudCopies();
      old.say('reconnecting');
      for (const view of [{ ...before, readAt: 2 }, { ...before, readAt: 2, error: 'no answer' }, { ...before, readAt: 3 }]) { useCloud.setState({ view: view as never }); await tick(); await tick(); }
      expect(made).toBe(1);
      expect(wireAsks).toEqual([]);
      off();
    });

    it('opened after the move on the copy saved before it: the message kept with that copy is in the chat there', async () => {
      const kept = { localId: 'local:1', key: 'own', botId: 'b1', threadId: 'old_1', text: 'are you there?', images: [], sentAt: 3, state: 'failed', error: 'No such chat.' };
      setState({ bots: [helloBot] as never, threads: [chat('old_1', 1)] as never, threadPick: { b1: 'old_1' }, selectedBotId: 'b1' });
      savedCopy = { data: serializeComputer(getState(), [kept as never]) };
      setState({ bots: [], threads: [], threadPick: {}, selectedBotId: null });
      useCloud.setState({ view: { ...after, readAt: 2 } as never, supported: true, busy: {} });
      await switchComputer('cloud');
      const ws = await arrives();
      expect(Object.values(useOutbox.getState().sends)).toMatchObject([{ threadId: 'new_1', state: 'failed', text: 'are you there?' }]);
      expect(getState().convo.new_1?.ids).toContain('local:1');
      expect(sent(ws)).toEqual([]);
    });
  });

  it('without the gateway, the brain’s own frames as before: no ticket is asked for', async () => {
    useCloud.setState({ view: { signedIn: true, paired: false, brain: true } as never, supported: true });
    await switchComputer('cloud');
    await tick(); await tick();
    expect(wireAsks).toHaveLength(0);
    expect(FakeSocket.all).toHaveLength(0);
  });
});

describe('the brain connected before the window asks for it', () => {
  const view = () => useCloud.setState({ view: { signedIn: true, paired: false, brain: true, brainWire: true } as never, supported: true });

  it('is the window’s own client, one socket, with its hello and what came since', async () => {
    const up = openBrainEarly();
    await tick(); await tick();
    const ws = FakeSocket.all.at(-1)!;
    ws.hello();
    expect(await up).toBe(true);
    ws.onmessage?.({ data: JSON.stringify({ type: 'event', event: 'bot.updated', seq: 4, payload: { ...helloBot, id: 'b2', name: 'Bo' } }) });
    expect(getState().bots).toEqual([]);
    view();
    await switchComputer('cloud');
    await tick();
    expect(FakeSocket.all).toHaveLength(1);
    expect(wireAsks.filter((a) => a.op === 'ticket')).toHaveLength(1);
    expect(useCloudLink.getState()).toMatchObject({ computer: 'cloud', ready: true, conn: 'connected' });
    expect(getState().conn).toBe('connected');
    expect(getState().bots.map((b) => b.name)).toEqual(['Ada', 'Bo']);
  });

  it('still on its way when the window takes it: the hello fills the window as it comes', async () => {
    const up = openBrainEarly();
    view();
    await switchComputer('cloud');
    await tick(); await tick();
    expect(getState().bots).toEqual([]);
    FakeSocket.all.at(-1)!.hello();
    expect(await up).toBe(true);
    await tick();
    expect(FakeSocket.all).toHaveLength(1);
    expect(getState().bots.map((b) => b.name)).toEqual(['Ada']);
  });

  it('refused, or not wanted after all, it is closed and the window opens its own', async () => {
    ticketAnswer = { error: { code: 'brain_off', message: 'off', status: 403 } };
    expect(await openBrainEarly()).toBe(false);
    ticketAnswer = { url: 'wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b', expiresAt: 1, deviceId: 'dev_mac1' };
    void openBrainEarly();
    await tick(); await tick();
    const first = FakeSocket.all.at(-1)!;
    closeBrainEarly();
    expect(first.readyState).toBe(3);
    view();
    await switchComputer('cloud');
    await tick(); await tick();
    expect(FakeSocket.all.at(-1)).not.toBe(first);
    FakeSocket.all.at(-1)!.hello();
    await tick();
    expect(getState().bots.map((b) => b.name)).toEqual(['Ada']);
  });
});
