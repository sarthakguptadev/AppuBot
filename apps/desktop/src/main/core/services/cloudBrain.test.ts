/**
 * The account's cloud brain on this Mac (cloudBrain.ts): followed only while the switch is on, its socket resumed
 * from the seq kept on disk, the window told of each change, a task's end or a question raised as an OS notification
 * while the window is hidden, and everything kept dropped when the switch goes off.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRAIN_PROTOCOL, type EventName } from '@appubot/protocol';
import type { WebSocketLike } from '@appubot/client';
import { CloudBrain } from './cloudBrain';
import type { NotifyOptions } from './notifications';

class FakeSocket implements WebSocketLike {
  readyState = 1;
  sent: string[] = [];
  onopen: WebSocketLike['onopen'] = null;
  onmessage: WebSocketLike['onmessage'] = null;
  onerror: WebSocketLike['onerror'] = null;
  onclose: WebSocketLike['onclose'] = null;
  send(d: string): void { this.sent.push(d); }
  close(): void { this.readyState = 3; this.onclose?.({}); }
  frame(f: Record<string, unknown>): void { this.onmessage?.({ data: JSON.stringify(f) }); }
}

const bot = { id: 'b1', slug: 'ada', name: 'Ada', providerId: 'brain', workspace: '', createdAt: 1, updatedAt: 1 };
const chat = { id: 'c1', title: 'Trip', createdAt: 1, updatedAt: 2, lastSeq: 4, botId: 'b1' };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

let dir: string;
let sockets: FakeSocket[];
let events: { event: EventName; payload: unknown }[];
let notes: NotifyOptions[];
const PLAN_SIGN_IN = { id: 'psi1', plan: 'claude', state: 'waiting', url: 'https://claude.ai/oauth/authorize', code: null, codeBack: true, expiresAt: null, message: null, startedAt: 1 };

let hidden: boolean;
let owner: { email: string } | null;

function brain() {
  return new CloudBrain({
    baseUrl: 'https://appu.bot/app', token: () => (owner ? 'tok' : null), owner: () => owner, dataDir: dir,
    emit: (event, payload) => { events.push({ event, payload }); },
    notify: (o) => { notes.push(o); }, hidden: () => hidden, downloadsDir: () => join(dir, 'dl'),
    fetch: (async (url: string | URL | Request) => {
      const u = String(url);
      if (u.endsWith('/v1/brain/ticket')) return json({ ticket: 'tk', url: 'wss://appu.bot/app/v1/brain/socket', expiresAt: 1 });
      if (u.endsWith('/v1/brain')) return json({ enabled: true, plan: 'free', caps: null, usage: null, home: null });
      if (u.includes('/files/read')) return new Response(new Uint8Array([104, 105]));
      if (u.endsWith('/v1/plans')) return json({ plans: [{ plan: 'chatgpt', signIn: 'device', available: true, connection: null }], signIn: null });
      if (u.endsWith('/v1/plans/claude/sign-in')) return json({ signIn: PLAN_SIGN_IN, connection: null });
      if (u.endsWith('/v1/plans/sign-in/psi1/code')) return json({ ...PLAN_SIGN_IN, codeBack: undefined });
      if (u.includes('/entries')) return json({ entries: [{ seq: 1, id: 'e1', chatId: 'c1', at: 1, kind: 'user', text: 'old' }], more: false });
      return json({ error: { code: 'not_found', message: 'no' } }, 404);
    }) as typeof fetch,
    openSocket: () => { const s = new FakeSocket(); sockets.push(s); queueMicrotask(() => s.onopen?.({})); return s; },
    log: { info() {}, warn() {}, debug() {} },
  });
}

async function opened(b: CloudBrain): Promise<FakeSocket> {
  b.follow(true);
  await vi.advanceTimersByTimeAsync(0);
  const s = sockets.at(-1)!;
  s.frame({ t: 'ready', v: BRAIN_PROTOCOL, seq: 4, bots: [bot], chats: [chat], tasks: [] });
  await vi.advanceTimersByTimeAsync(0);
  return s;
}

beforeEach(() => { vi.useFakeTimers(); dir = mkdtempSync(join(tmpdir(), 'brain-')); sockets = []; events = []; notes = []; hidden = true; owner = { email: 'a@b.c' }; });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

describe('the cloud brain on this Mac', () => {
  it('asks nothing while the switch is off', async () => {
    const b = brain();
    b.follow(false);
    await vi.advanceTimersByTimeAsync(10);
    expect(sockets).toHaveLength(0);
    expect(b.snapshot().on).toBe(false);
  });

  it('reads what the plan allows again once the account is on another plan, and not for the same one', async () => {
    const b = brain();
    await opened(b);
    const reads = () => (b as unknown as { statusAt: number }).statusAt;
    b.planIs('free');
    await vi.advanceTimersByTimeAsync(1_000);
    const at = reads();
    expect(at).toBeGreaterThan(0);
    b.planIs('free');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(reads()).toBe(at);
    b.planIs('starter');
    await vi.advanceTimersByTimeAsync(0);
    expect(reads()).toBeGreaterThan(at);
  });

  it('follows the brain once on, and tells the window what it holds', async () => {
    const b = brain();
    const s = await opened(b);
    expect(JSON.parse(s.sent[0]!)).toEqual({ t: 'hello', v: BRAIN_PROTOCOL, lastSeq: 0 });
    const v = b.snapshot();
    expect(v).toMatchObject({ on: true, link: 'open', bots: [{ id: 'b1' }], chats: [{ id: 'c1' }] });
    expect(events.some((e) => e.event === 'brain.updated')).toBe(true);
    s.frame({ t: 'turn', chatId: 'c1', turnId: 'u1', state: 'running' });
    expect(b.snapshot().turns).toEqual({ c1: { turnId: 'u1', state: 'running' } });
    s.frame({ t: 'turn', chatId: 'c1', turnId: 'u1', state: 'done' });
    expect(b.snapshot().turns).toEqual({});
  });

  it('keeps the newest seq on disk and resumes from it next launch', async () => {
    const b = brain();
    const s = await opened(b);
    s.frame({ t: 'entry', entry: { seq: 9, id: 'e9', chatId: 'c1', at: 9, kind: 'assistant', text: 'hi' } });
    expect(events.find((e) => e.event === 'brain.entry')?.payload).toMatchObject({ seq: 9 });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(existsSync(join(dir, 'cloud-brain.json'))).toBe(true);
    expect(readFileSync(join(dir, 'cloud-brain.json'), 'utf8')).toContain('"lastSeq\\":9');
    b.shutdown();
    const again = brain();
    again.follow(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(sockets.at(-1)!.sent[0]!)).toMatchObject({ lastSeq: 9 });
    expect(await again.entries('c1')).toEqual(expect.arrayContaining([expect.objectContaining({ seq: 9 }), expect.objectContaining({ seq: 1 })]));
  });

  it('a file kept for another account is dropped', async () => {
    const b = brain();
    const s = await opened(b);
    s.frame({ t: 'entry', entry: { seq: 5, id: 'e5', chatId: 'c1', at: 5, kind: 'user', text: 'x' } });
    await vi.advanceTimersByTimeAsync(2_000);
    b.shutdown();
    owner = { email: 'someone@else.c' };
    const other = brain();
    other.follow(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(JSON.parse(sockets.at(-1)!.sent[0]!)).toMatchObject({ lastSeq: 0 });
  });

  it('raises a task that needs the person while the window is hidden, with the bot\'s name only', async () => {
    const b = brain();
    const s = await opened(b);
    s.frame({ t: 'notice', notice: { code: 'needs_you', at: 1, chatId: 'c1', taskId: 'k1' } });
    s.frame({ t: 'notice', notice: { code: 'needs_you', at: 1, chatId: 'c1', taskId: 'k1' } });
    expect(notes).toEqual([expect.objectContaining({ title: 'Ada needs you', computer: 'cloud', threadId: 'c1', about: 'question' })]);
    hidden = false;
    s.frame({ t: 'notice', notice: { code: 'task_ended', at: 2, chatId: 'c1', taskId: 'k1' } });
    expect(notes).toHaveLength(1);
    expect(events.filter((e) => e.event === 'brain.notice')).toHaveLength(2);
  });

  it('the same notice from the push is raised once', async () => {
    const b = brain();
    await opened(b);
    const notice = { code: 'task_ended' as const, at: 3, chatId: 'c1', taskId: 'k2' };
    b.pushed({ type: 'brain', at: 3, notice });
    b.pushed({ type: 'brain', at: 3, notice });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toBe('Ada finished');
  });

  it('the switch going off stops it and drops what was kept', async () => {
    const b = brain();
    const s = await opened(b);
    s.frame({ t: 'entry', entry: { seq: 6, id: 'e6', chatId: 'c1', at: 6, kind: 'user', text: 'x' } });
    await vi.advanceTimersByTimeAsync(2_000);
    b.follow(false);
    expect(b.snapshot()).toMatchObject({ on: false, chats: [], bots: [] });
    expect(existsSync(join(dir, 'cloud-brain.json'))).toBe(false);
  });

  it('downloads a file of the saved home into Downloads', async () => {
    const b = brain();
    await opened(b);
    const r = await b.download('/docs/notes.txt');
    expect(r.path).toBe(join(dir, 'dl', 'notes.txt'));
    expect(readFileSync(r.path, 'utf8')).toBe('hi');
  });

  it('refuses calls while off', () => {
    const b = brain();
    expect(() => b.cancel('u1')).toThrow();
    expect(() => b.files('/')).toThrow();
    expect(() => b.plans()).toThrow();
    expect(() => b.planSignIn('claude')).toThrow();
  });

  it('reads the plans and signs one in while followed, and keeps the backend\'s refusal code', async () => {
    const b = brain();
    await opened(b);
    expect((await b.plans()).plans.map((p) => p.plan)).toEqual(['chatgpt']);
    expect((await b.planSignIn('claude')).signIn?.codeBack).toBe(true);
    expect((await b.planSignInCode('psi1', 'abc#def')).codeBack).toBeUndefined();
    await expect(b.planDisconnect('grok')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('the cloud brain over its gateway (the window holds the socket)', () => {
  it('follows only the account: its status, no socket, nothing kept on disk', async () => {
    const b = brain();
    b.follow(true, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(0);
    expect(b.wired).toBe(true);
    const v = b.snapshot();
    expect(v.on).toBe(true);
    expect(v.status?.plan).toBe('free');
    expect(v.chats).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(existsSync(join(dir, 'cloud-brain.json'))).toBe(false);
  });

  it('refuses the chat calls of its own frames', async () => {
    const b = brain();
    b.follow(true, true);
    expect(() => b.send({ text: 'hi', botId: 'b1', clientId: 'x' })).toThrow(expect.objectContaining({ code: 'unavailable' }));
  });

  it('switching ways drops the chats kept for its own frames and closes their socket', async () => {
    const b = brain();
    const s = await opened(b);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(existsSync(join(dir, 'cloud-brain.json'))).toBe(true);
    b.follow(true, true);
    expect(s.readyState).toBe(3);
    expect(existsSync(join(dir, 'cloud-brain.json'))).toBe(false);
    expect(b.snapshot().chats).toEqual([]);
    expect(sockets).toHaveLength(1);
  });

  /** the same brain with its first answer to `/v1/brain` held or failing */
  const first = (b: CloudBrain, answer: () => Promise<Response>) => {
    const deps = (b as unknown as { deps: { fetch: typeof fetch } }).deps;
    const real = deps.fetch;
    let n = 0;
    deps.fetch = (async (u: string, i?: RequestInit) => (String(u).endsWith('/v1/brain') && n++ === 0 ? answer() : real(u, i))) as typeof fetch;
  };

  it('switching ways while the status is on its way reads it again for the new way', async () => {
    const b = brain();
    first(b, () => new Promise(() => undefined));
    b.follow(true);
    void b.view(true);
    await vi.advanceTimersByTimeAsync(0);
    b.follow(true, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(b.snapshot().status?.plan).toBe('free');
  });

  it('a first status that failed is asked again', async () => {
    const b = brain();
    first(b, () => Promise.reject(new Error('offline')));
    b.follow(true, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(b.snapshot().status).toBeNull();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(b.snapshot().status?.plan).toBe('free');
    b.stop();
  });

  it('raises no OS notification for a chat (they come over the gateway, as a computer’s do), but reads the status on a plan notice', async () => {
    const b = brain();
    b.follow(true, true);
    await vi.advanceTimersByTimeAsync(0);
    b.pushed({ notice: { code: 'reply', at: 5, chatId: 'c1' } } as never);
    expect(notes).toHaveLength(0);
    b.pushed({ notice: { code: 'free_ending', at: 6 } } as never);
    expect(events.some((e) => e.event === 'brain.notice')).toBe(true);
  });
});
