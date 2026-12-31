/**
 * The brain as a gateway, as this core reaches it (brainWire.ts): whether it answers for the account, a ticket for the
 * window's socket, and the gateway's own files with the session (nothing else).
 */
import { describe, expect, it } from 'vitest';
import { BrainWire, CHECK_EVERY_MS, wirePathOk } from './brainWire';

const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const log = { info() {}, warn() {}, debug() {} };

function rig(answer: (url: string, init?: RequestInit) => Response | Promise<Response>, token: string | null = 'tok') {
  const calls: { url: string; init?: RequestInit }[] = [];
  const w = new BrainWire({ baseUrl: 'https://appu.bot/app', token: () => token, log, fetch: (async (u: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(u), init }); return answer(String(u), init); }) as typeof fetch });
  return { w, calls };
}

describe('the brain’s gateway from this core', () => {
  it('asks its health with the session: on when it answers ok', async () => {
    const { w, calls } = rig(() => json({ ok: true, version: 'cloud' }));
    expect(w.on).toBeUndefined();
    expect(await w.check()).toBe(true);
    expect(calls[0]!.url).toBe('https://appu.bot/app/v1/brain/gw/api/health');
    expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe('Bearer tok');
    // within CHECK_EVERY_MS it isn't asked again
    expect(await w.check()).toBe(true);
    expect(calls).toHaveLength(1);
    expect(await w.check(true)).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('off where the backend has no gateway (404) or the account no brain (403)', async () => {
    expect(await rig(() => json({ error: { code: 'not_found' } }, 404)).w.check()).toBe(false);
    expect(await rig(() => json({ error: { code: 'brain_off' } }, 403)).w.check()).toBe(false);
  });

  it('keeps what it knew when the network fails, and asks again a minute on rather than at every read', async () => {
    let fail = false;
    const { w, calls } = rig(() => { if (fail) throw new Error('offline'); return json({ ok: true }); });
    expect(await w.check()).toBe(true);
    fail = true;
    expect(await w.check(true)).toBe(true);
    expect(await w.check()).toBe(true);
    expect(calls).toHaveLength(2);
    expect(CHECK_EVERY_MS).toBeGreaterThan(60_000);
  });

  it('signed out: asks nothing', async () => {
    const { w, calls } = rig(() => json({ ok: true }), null);
    expect(await w.check()).toBeUndefined();
    expect(calls).toHaveLength(0);
    await expect(w.ticket()).rejects.toMatchObject({ code: 'signed_out' });
  });

  it('a ticket is the gateway socket’s whole address', async () => {
    const { w, calls } = rig(() => json({ ticket: 'bt1.a.b', url: 'wss://appu.bot/app/v1/brain/socket?ticket=bt1.a.b', expiresAt: 99 }));
    expect(await w.ticket()).toEqual({ url: 'wss://appu.bot/app/v1/brain/gw/ws?ticket=bt1.a.b', expiresAt: 99 });
    expect(calls[0]!.url).toBe('https://appu.bot/app/v1/brain/ticket');
    expect(calls[0]!.init?.method).toBe('POST');
  });

  it('a refused ticket keeps the backend’s code (the window says it), and turns the gateway off when it is off', async () => {
    const ended = rig(() => json({ error: { code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' } }, 403));
    await expect(ended.w.ticket()).rejects.toMatchObject({ code: 'free_ended', message: 'Choose a plan to keep your bots running in the cloud.' });
    expect(ended.w.on).toBe(false);
    await expect(rig(() => json({}, 401)).w.ticket()).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(rig(() => json({}, 502)).w.ticket()).rejects.toMatchObject({ code: 'unreachable' });
    await expect(rig(() => { throw new Error('offline'); }).w.ticket()).rejects.toMatchObject({ code: 'unreachable' });
  });

  it('a week that is over isn’t a gateway that is gone; the next answer says which', async () => {
    let code = 'free_ended';
    const { w } = rig((url) => (String(url).endsWith('/api/health') ? json({ ok: true }) : json({ error: { code, message: 'No.' } }, 403)));
    await expect(w.ticket()).rejects.toMatchObject({ code });
    expect(w.ended).toBe(true);
    expect(await w.check(true)).toBe(true);
    expect(w.ended).toBe(false);
    code = 'brain_off';
    await expect(w.ticket()).rejects.toMatchObject({ code });
    expect(w.ended).toBe(false);
  });

  it('fetches the gateway’s own files, pages and uploads only', async () => {
    const { w, calls } = rig(() => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/png' } }));
    const r = await w.fetch('/files/f_1?download=1', { range: 'bytes=0-1' });
    expect(r).toMatchObject({ status: 200, type: 'image/png' });
    expect([...r.bytes]).toEqual([1, 2, 3]);
    expect(calls[0]!.url).toBe('https://appu.bot/app/v1/brain/gw/files/f_1?download=1');
    expect(new Headers(calls[0]!.init?.headers).get('range')).toBe('bytes=0-1');
    await w.fetch('/api/files', { method: 'POST', body: new Uint8Array([1]), type: 'multipart/form-data; boundary=x' });
    expect(calls[1]!.init?.method).toBe('POST');
    for (const bad of ['/v1/account', '//evil.example/x', '/files/../account', '/files/a/b', 'https://evil.example/files/x', '/api/keys']) {
      await expect(w.fetch(bad)).rejects.toMatchObject({ code: 'bad_path' });
    }
    await expect(w.fetch('/files/x', { method: 'POST' })).rejects.toMatchObject({ code: 'bad_path' });
    expect(calls).toHaveLength(2);
  });

  it('the paths it lets through', () => {
    expect(wirePathOk('/pages/p_1?v=2', 'GET')).toBe(true);
    expect(wirePathOk('/dashboard-pages/d_1', 'GET')).toBe(true);
    expect(wirePathOk('/files/%2e%2e', 'GET')).toBe(false);
    expect(wirePathOk('/api/files', 'GET')).toBe(false);
    expect(wirePathOk('/files/f_1/small', 'POST')).toBe(true);
    expect(wirePathOk('/files/f_1/small', 'GET')).toBe(false);
    expect(wirePathOk('/files/f_1', 'POST')).toBe(false);
    expect(wirePathOk('/export', 'POST')).toBe(true);
    expect(wirePathOk('/export', 'GET')).toBe(false);
  });
});
