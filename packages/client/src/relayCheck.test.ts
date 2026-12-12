import { describe, expect, it } from 'vitest';
import { textBytes } from '@appubot/protocol';
import { relayCheck, type RelayResponse } from './connect';

const answer = (status: number, body: unknown): RelayResponse => ({ status, headers: {}, body: textBytes(JSON.stringify(body)) });

describe('relayCheck', () => {
  it('times one round trip once the channel is open', async () => {
    let clock = 1000;
    const paths: string[] = [];
    const session = {
      ready: Promise.resolve(),
      request: async (head: { path: string }) => { paths.push(head.path); clock += 420; return answer(200, { ok: true, version: '1' }); },
    };
    expect(await relayCheck(session, { now: () => clock })).toEqual({ ok: true, ms: 420 });
    expect(paths).toEqual(['/api/health']);
  });

  it('is no answer when the channel never opens, the server refuses or says it is not well', async () => {
    const never = { ready: new Promise<void>(() => undefined), request: async () => answer(200, { ok: true }) };
    expect(await relayCheck(never, { timeoutMs: 20 })).toEqual({ ok: false });
    const failed = { ready: Promise.reject(new Error('not on Connect')), request: async () => answer(200, { ok: true }) };
    failed.ready.catch(() => undefined);
    expect(await relayCheck(failed)).toEqual({ ok: false });
    expect(await relayCheck({ ready: Promise.resolve(), request: async () => answer(502, {}) })).toEqual({ ok: false });
    expect(await relayCheck({ ready: Promise.resolve(), request: async () => answer(200, { ok: false }) })).toEqual({ ok: false });
    expect(await relayCheck({ ready: Promise.resolve(), request: async () => { throw new Error('dropped'); } })).toEqual({ ok: false });
  });

  it('gives up when the answer takes longer than the time allowed', async () => {
    const slow = { ready: Promise.resolve(), request: (_h: unknown, _b: unknown, o: { signal?: AbortSignal }) => new Promise<RelayResponse>((_r, reject) => o.signal?.addEventListener('abort', () => reject(new Error('aborted')))) };
    expect(await relayCheck(slow, { timeoutMs: 20 })).toEqual({ ok: false });
  });
});
