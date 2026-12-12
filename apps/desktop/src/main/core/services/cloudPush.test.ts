/**
 * The account's push (cloudPush.ts): one socket to the backend with the session, a read on every push and on every
 * (re)open, a ping answered or the socket closed, reconnects that wait longer each time, a backend from before the
 * push asked again only an hour on, and nothing at all signed out or on a non-https backend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloudPush, OLD_BACKEND_MS, PING_MS, RETRY_MS, type PushSocket } from './cloudPush';

class FakeSocket implements PushSocket {
  handlers: Record<string, ((...a: unknown[]) => void)[]> = {};
  sent: string[] = [];
  terminated = false;
  constructor(readonly url: string, readonly headers: Record<string, string>) {}
  on(e: string, f: (...a: never[]) => void): this { (this.handlers[e] ??= []).push(f as (...a: unknown[]) => void); return this; }
  fire(e: string, ...a: unknown[]): void { for (const f of this.handlers[e] ?? []) f(...a); }
  send(d: string): void { this.sent.push(d); }
  terminate(): void { if (this.terminated) return; this.terminated = true; this.fire('close'); }
}

let made: FakeSocket[];
let nudges: number;
let token: string | null;
const push = (baseUrl = 'https://appu.bot/app') => new CloudPush({
  baseUrl, token: () => token, onNudge: () => { nudges += 1; }, log: { info() {}, debug() {} },
  socket: (url, headers) => { const s = new FakeSocket(url, headers); made.push(s); return s; },
});

beforeEach(() => { vi.useFakeTimers(); made = []; nudges = 0; token = 'tok'; });
afterEach(() => vi.useRealTimers());

describe('the account push', () => {
  it('opens one socket with the session, and reads the account when it opens and on every push', () => {
    const p = push();
    p.start(); p.start();
    expect(made).toHaveLength(1);
    expect(made[0]!.url).toBe('wss://appu.bot/app/v1/presence');
    expect(made[0]!.headers).toEqual({ authorization: 'Bearer tok' });
    made[0]!.fire('open');
    expect(nudges).toBe(1);
    made[0]!.fire('message', JSON.stringify({ type: 'computer', id: 'acc_1', awake: true, at: 1 }));
    made[0]!.fire('message', 'pong');
    expect(nudges).toBe(2);
    expect(p.counts.pushes).toBe(1);
    p.stop();
    expect(made[0]!.terminated).toBe(true);
    vi.advanceTimersByTime(OLD_BACKEND_MS * 2);
    expect(made).toHaveLength(1);
  });

  it('pings, and closes and reopens a socket that stopped answering', () => {
    const p = push();
    p.start();
    made[0]!.fire('open');
    vi.advanceTimersByTime(PING_MS);
    expect(made[0]!.sent).toEqual(['ping']);
    made[0]!.fire('message', 'pong');
    vi.advanceTimersByTime(PING_MS * 3);
    expect(made[0]!.terminated).toBe(true);
    vi.advanceTimersByTime(RETRY_MS[0]!);
    expect(made).toHaveLength(2);
    p.stop();
  });

  it('reconnects longer apart each time, and soon again once one opened', () => {
    const p = push();
    p.start();
    made[0]!.fire('close');
    vi.advanceTimersByTime(RETRY_MS[0]! - 1);
    expect(made).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(made).toHaveLength(2);
    made[1]!.fire('close');
    vi.advanceTimersByTime(RETRY_MS[1]! - 1);
    expect(made).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(made).toHaveLength(3);
    made[2]!.fire('open');
    made[2]!.fire('close');
    vi.advanceTimersByTime(RETRY_MS[0]!);
    expect(made).toHaveLength(4);
    p.stop();
  });

  it('asks a backend from before the push again only an hour on; a refused session or a rate limit the usual way', () => {
    const p = push();
    p.start();
    made[0]!.fire('unexpected-response', {}, { statusCode: 404 });
    vi.advanceTimersByTime(OLD_BACKEND_MS - 1);
    expect(made).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(made).toHaveLength(2);
    made[1]!.fire('unexpected-response', {}, { statusCode: 429 });
    vi.advanceTimersByTime(RETRY_MS[1]!);
    expect(made).toHaveLength(3);
    p.stop();
  });

  it('nothing signed out, or on a backend that isn\'t https (the dev fake)', () => {
    token = null;
    push().start();
    push('http://127.0.0.1:8787').start();
    expect(made).toHaveLength(0);
  });
});
