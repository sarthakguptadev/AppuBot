import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { freeLimitError, freeLimitRefusal, freeLimitWait, openCodeStatusPort } from './openCodeLimit';

let server: Server | undefined;
afterEach(() => { server?.close(); server = undefined; });

/** OpenCode 1's local server, saying these in turn (the last one stays) of the chats that began in /was; of any other folder it says nothing */
async function serve(...says: unknown[]): Promise<{ port: number; asked: () => number }> {
  let n = 0;
  server = createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/session/ses_a') { res.end(JSON.stringify({ id: 'ses_a', directory: '/was' })); return; }
    expect(req.url).toMatch(/^\/session\/status/);
    if (req.url !== '/session/status?directory=%2Fwas') { res.end('{}'); return; }
    res.end(JSON.stringify(says[Math.min(n++, says.length - 1)]));
  });
  await new Promise<void>((r) => { server!.listen(0, '127.0.0.1', r); });
  return { port: (server.address() as AddressInfo).port, asked: () => n };
}

describe('OpenCode’s free limit', () => {
  it('of version 1 is read from its status while it waits, with the time it resets', async () => {
    const next = Date.now() + 3600_000;
    const s = await serve({}, { ses_a: { type: 'busy' } }, { ses_a: { type: 'retry', attempt: 1, next, action: { reason: 'free_tier_limit' } } });
    await expect(freeLimitWait(s.port, 'ses_a', new AbortController().signal, 5)).rejects.toThrow(freeLimitError(next).message);
    expect(freeLimitError(next).message).toMatch(/^Free usage limit reached, resets at \d{1,2}:\d{2} (AM|PM)\.$/);
  });

  it('leaves another chat’s wait, and a retry for any other reason, alone, and stops when the turn is over', async () => {
    const s = await serve({ ses_b: { type: 'retry', next: 1, action: { reason: 'free_tier_limit' } }, ses_a: { type: 'retry', attempt: 2, next: 1 } });
    const stop = new AbortController();
    let failed = false;
    freeLimitWait(s.port, 'ses_a', stop.signal, 5).catch(() => { failed = true; });
    await new Promise((r) => setTimeout(r, 80));
    stop.abort();
    await new Promise((r) => setTimeout(r, 20));
    const asked = s.asked();
    expect(asked).toBeGreaterThan(1);
    await new Promise((r) => setTimeout(r, 40));
    expect([failed, s.asked()]).toEqual([false, asked]);
  });

  it('of version 2 comes with its refusal', () => {
    const now = Date.UTC(2027, 0, 1, 12);
    const refusal = { code: -32603, message: 'Internal error: Free usage limit reached.', data: { errorName: 'provider.free-limit', status: 429, retryAfterMs: 3_809_000 } };
    expect(freeLimitRefusal(refusal, now)?.message).toBe(freeLimitError(now + 3_809_000, now).message);
    expect(freeLimitRefusal({ code: -32603, message: 'Internal error' })).toBeUndefined();
    expect(freeLimitRefusal(new Error('x'))).toBeUndefined();
  });

  it('gives a port to version 1 alone', async () => {
    expect(await openCodeStatusPort('opencode', '1.19.6')).toBeGreaterThan(0);
    expect(await openCodeStatusPort('opencode', '2.6.5')).toBeUndefined();
    expect(await openCodeStatusPort('opencode', undefined)).toBeUndefined();
    expect(await openCodeStatusPort('codex', '1.0.0')).toBeUndefined();
  });
});
