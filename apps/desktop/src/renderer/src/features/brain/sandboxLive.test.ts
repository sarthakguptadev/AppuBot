/**
 * The bot browser on the computer on demand (sandboxLive.ts): its methods go to the computer's own live socket and
 * its frames come back to the brain's client's listeners; everything else stays on the brain; nothing opens while
 * the account's computer isn't the one on demand; and the socket closes after the last browser stops being watched.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GatewayLike } from '../../lib/gateway';
import { SANDBOX_LIVE_GRACE_MS, withSandboxLive } from './sandboxLive';

type Fn = (event: string, payload: unknown, seq: number) => void;

function brainClient() {
  const calls: string[] = [];
  const fns = new Set<Fn>();
  const c = {
    state: 'connected', snapshot: null, connect() {}, close() {}, fileUrl: (f: unknown) => String(f),
    call: async (m: string) => { calls.push(m); return { ok: true }; },
    onAny: (fn: Fn) => { fns.add(fn); return () => fns.delete(fn); },
    onState: () => () => undefined,
  } as unknown as GatewayLike;
  return { c, calls, emit: (e: string, p: unknown) => { for (const fn of fns) fn(e, p, 1); } };
}

function liveRig(ready = true, computerOf?: (botId: string) => string) {
  const at = { on: ready, gone: '' };
  const brain = brainClient();
  const live = { calls: [] as string[], made: 0, closed: 0, asked: [] as (string | undefined)[], fail: false, emit: null as Fn | null, state: null as ((s: string) => void) | null };
  const c = withSandboxLive(brain.c, {
    ...(computerOf ? { computerOf } : {}),
    liveUrl: async () => 'wss://sbx.test/live?t=1',
    on: (id) => { live.asked.push(id); return at.on && (id === undefined || id !== at.gone); },
    device: { id: 'dev', name: 'Mac', platform: 'desktop' },
    make: () => {
      live.made += 1;
      return {
        state: 'connected' as const,
        connect() {}, close() { live.closed += 1; },
        call: (async (m: string) => { live.calls.push(m); if (live.fail) throw new Error('no'); return { botId: 'b1', state: 'on', tabs: [], control: null }; }) as never,
        onAny: ((fn: Fn) => { live.emit = fn; return () => undefined; }) as never,
        onState: ((fn: (s: string) => void) => { live.state = fn; return () => undefined; }) as never,
      };
    },
  });
  return { c, brain, live, at };
}

afterEach(() => { vi.useRealTimers(); });

describe('the bot browser on the computer on demand', () => {
  it('its methods go to the computer’s live socket, everything else to the brain', async () => {
    const r = liveRig();
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    await r.c.call('chat.send', { botId: 'b1', text: 'hi', attachments: [], images: [] } as never);
    expect(r.live.calls).toEqual(['browser.watch']);
    expect(r.brain.calls).toEqual(['chat.send']);
    expect(r.live.made).toBe(1);
  });

  it('its frames reach the brain client’s listeners, and the brain’s own events still do', async () => {
    const r = liveRig();
    const heard: string[] = [];
    r.c.onAny((e) => heard.push(e));
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    r.live.emit!('browser.frame', {}, 1);
    r.live.emit!('computer.status', {}, 2);
    r.brain.emit('thread.updated', {});
    expect(heard).toEqual(['browser.frame', 'thread.updated']);
  });

  it('nothing opens while the account’s computer isn’t the one on demand', async () => {
    const r = liveRig(false);
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    expect(r.live.made).toBe(0);
    expect(r.brain.calls).toEqual(['browser.watch']);
  });

  it('the socket closes a little after the last browser stops being watched', async () => {
    vi.useFakeTimers();
    const r = liveRig();
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    await r.c.call('browser.watch', { botId: 'b1', on: false });
    expect(r.live.closed).toBe(0);
    vi.advanceTimersByTime(SANDBOX_LIVE_GRACE_MS + 1);
    expect(r.live.closed).toBe(1);
    // a stop with nothing open asks nothing
    await r.c.call('browser.watch', { botId: 'b1', on: false });
    expect(r.live.made).toBe(1);
  });

  it('back after a drop it watches again, and a watch refused holds nothing open', async () => {
    vi.useFakeTimers();
    const r = liveRig();
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    r.live.state!('reconnecting');
    r.live.state!('connected');
    expect(r.live.calls).toEqual(['browser.watch', 'browser.watch']);
    r.live.fail = true;
    await expect(r.c.call('browser.watch', { botId: 'b1', on: true })).rejects.toThrow('no');
    vi.advanceTimersByTime(SANDBOX_LIVE_GRACE_MS + 1);
    expect(r.live.closed).toBe(1);
  });

  it('the computer gone: its socket closes with the next of those calls, which the brain answers', async () => {
    const r = liveRig();
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    r.at.on = false;
    await r.c.call('browser.watch', { botId: 'b1', on: false });
    expect(r.live.closed).toBe(1);
    expect(r.brain.calls).toEqual(['browser.watch']);
  });

  it('several computers: a socket to each bot’s own, closed when its computer goes', async () => {
    const r = liveRig(true, (botId) => `sbx_${botId}`);
    await r.c.call('browser.watch', { botId: 'b1', on: true });
    await r.c.call('browser.watch', { botId: 'b2', on: true });
    await r.c.call('browser.control', { botId: 'b1', on: true } as never);
    expect(r.live.made).toBe(2);
    expect(new Set(r.live.asked)).toEqual(new Set(['sbx_b1', 'sbx_b2']));
    r.at.gone = 'sbx_b1';
    await r.c.call('browser.watch', { botId: 'b2', on: true });
    expect([r.live.made, r.live.closed]).toEqual([2, 1]);
  });
});
