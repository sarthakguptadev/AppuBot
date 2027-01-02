/**
 * Which of the cloud's two addresses is used (cloudAddress.ts): the other one only when the first lets nothing
 * through while the web works, kept over a restart, given back when it fails in turn; and a request that changes
 * something goes twice only if the first never left this computer.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACCOUNT_URL, LEGACY_ACCOUNT_URL } from '@appubot/protocol';
import { CHECK_AGAIN_MS, CloudAddress, WORKS_FOR_MS, mayGoAgain } from './cloudAddress';
import { silentLogger } from '../util';

const connectFailed = () => new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
const cutOff = () => new TypeError('fetch failed', { cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }) });
const isCheck = (url: string) => url.endsWith('/v1/billing/catalog') || url.includes('version-policy');

let dir: string;
let now = 0;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cloud-address-')); now = 1_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

function rig(o: { second?: string | null; first?: string } = {}) {
  const net = { first: true, second: true, web: true, fail: connectFailed };
  const sent: string[] = [];
  const blocked: boolean[] = [];
  const moved = vi.fn();
  const first = o.first ?? ACCOUNT_URL;
  const fetch = (async (input: string, init?: RequestInit) => {
    const up = input.startsWith(first) ? net.first : input.startsWith(LEGACY_ACCOUNT_URL) ? net.second : net.web;
    if (!isCheck(input)) sent.push(`${init?.method ?? 'GET'} ${input}`);
    if (!up) throw net.fail();
    return new Response('{}');
  }) as unknown as typeof globalThis.fetch;
  const make = () => new CloudAddress({ first, second: o.second === undefined ? LEGACY_ACCOUNT_URL : o.second, file: join(dir, 'a.json'), fetch, onMoved: moved, onBlocked: (b) => blocked.push(b), log: silentLogger });
  return { net, sent, blocked, moved, make, a: make() };
}
const read = `${ACCOUNT_URL}/v1/overview`;

describe('the address in use', () => {
  it('stays at appu.bot while it answers', async () => {
    const { a, sent, moved } = rig();
    await a.fetch(read);
    expect(sent).toEqual([`GET ${read}`]);
    expect(a.now).toBe(ACCOUNT_URL);
    expect(moved).not.toHaveBeenCalled();
  });

  it('goes to the other when appu.bot lets nothing through, for the sockets too', async () => {
    const { a, net, sent, moved, blocked } = rig();
    net.first = false;
    expect((await a.fetch(read)).ok).toBe(true);
    expect(sent).toEqual([`GET ${read}`, `GET ${LEGACY_ACCOUNT_URL}/v1/overview`]);
    expect(a.at('wss://appu.bot/app/v1/brain/gw/ws?ticket=t')).toBe('wss://account.appubot.com/v1/brain/gw/ws?ticket=t');
    expect(a.at('https://appu.bot/apple')).toBe('https://appu.bot/apple');
    expect(moved).toHaveBeenCalledTimes(1);
    expect(blocked).toEqual([]);
  });

  it('is kept for the next launch, and given back when it fails and appu.bot answers', async () => {
    const r = rig();
    r.net.first = false;
    await r.a.fetch(read);
    const next = r.make();
    expect(next.now).toBe(LEGACY_ACCOUNT_URL);
    r.sent.length = 0;
    await next.fetch(read);
    expect(r.sent).toEqual([`GET ${LEGACY_ACCOUNT_URL}/v1/overview`]);
    r.net.first = true; r.net.second = false;
    await next.fetch(read);
    expect(next.now).toBe(ACCOUNT_URL);
    expect(r.make().now).toBe(ACCOUNT_URL);
  });

  it('a file that names another address is not followed', async () => {
    const r = rig();
    r.net.first = false;
    await r.a.fetch(read);
    expect(JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8'))).toEqual({ address: LEGACY_ACCOUNT_URL });
    expect(rig({ second: null }).a.now).toBe(ACCOUNT_URL);
  });

  it('a request that failed while appu.bot still answers changes nothing', async () => {
    const r = rig();
    const once = vi.fn(async (input: string) => { if (!isCheck(input)) throw cutOff(); return new Response('{}'); });
    const a = new CloudAddress({ first: ACCOUNT_URL, second: LEGACY_ACCOUNT_URL, file: join(dir, 'b.json'), fetch: once as unknown as typeof fetch, onMoved: r.moved, log: silentLogger });
    await expect(a.fetch(read)).rejects.toThrow('fetch failed');
    expect(once.mock.calls.filter(([u]) => !isCheck(u))).toHaveLength(1);
    expect(a.now).toBe(ACCOUNT_URL);
  });

  it('offline is not a block: nothing moves and nothing is said', async () => {
    const r = rig();
    r.net.first = r.net.second = r.net.web = false;
    await expect(r.a.fetch(read)).rejects.toThrow();
    expect(r.a.now).toBe(ACCOUNT_URL);
    expect(r.blocked).toEqual([]);
  });

  it('both failing while the web works is a block, until one answers', async () => {
    const r = rig();
    r.net.first = r.net.second = false;
    await expect(r.a.fetch(read)).rejects.toThrow();
    expect(r.a.blocked).toBe(true);
    r.net.second = true;
    now += CHECK_AGAIN_MS;
    await r.a.fetch(read);
    expect(r.a.now).toBe(LEGACY_ACCOUNT_URL);
    expect(r.blocked).toEqual([true, false]);
  });

  it('a backend of its own (staging, a test, someone’s server) is never swapped', async () => {
    const r = rig({ first: 'https://account-staging.appubot.com', second: null });
    r.net.first = false;
    await expect(r.a.fetch('https://account-staging.appubot.com/v1/overview')).rejects.toThrow();
    expect(r.sent).toEqual(['GET https://account-staging.appubot.com/v1/overview']);
    expect(r.a.now).toBe('https://account-staging.appubot.com');
  });
});

describe('before a page opens in the browser', () => {
  function counted() {
    const net = { first: true, second: true };
    const asked: string[] = [];
    const fetch = (async (input: string) => {
      asked.push(input);
      if (!(input.startsWith(ACCOUNT_URL) ? net.first : net.second)) throw connectFailed();
      return new Response('{}');
    }) as unknown as typeof globalThis.fetch;
    return { net, asked, a: new CloudAddress({ first: ACCOUNT_URL, second: LEGACY_ACCOUNT_URL, file: join(dir, 'c.json'), fetch, log: silentLogger }) };
  }

  it('an address that answered lately is not asked again, and two askers share one question', async () => {
    const { a, asked } = counted();
    await Promise.all([a.confirm(), a.confirm()]);
    await a.confirm();
    expect(asked).toHaveLength(1);
    now += WORKS_FOR_MS;
    await a.confirm();
    expect(asked).toHaveLength(2);
  });

  it('any answer counts, and a failed request makes it ask again', async () => {
    const { a, net, asked } = counted();
    await a.fetch(read);
    await a.confirm();
    expect(asked).toEqual([read]);
    net.first = net.second = false;
    await expect(a.fetch(read)).rejects.toThrow();
    net.second = true;
    now += CHECK_AGAIN_MS;
    await a.confirm();
    expect(a.now).toBe(LEGACY_ACCOUNT_URL);
  });
});

describe('a request that changes something', () => {
  const post = { method: 'POST', body: '{}' };

  it('goes to the other address when the first was never reached', async () => {
    const r = rig();
    r.net.first = false;
    await r.a.fetch(`${ACCOUNT_URL}/v1/checkout`, post);
    expect(r.sent).toEqual([`POST ${ACCOUNT_URL}/v1/checkout`, `POST ${LEGACY_ACCOUNT_URL}/v1/checkout`]);
  });

  it('is never sent again once it may have arrived; the next one goes to the other address', async () => {
    const r = rig();
    r.net.first = false; r.net.fail = cutOff;
    await expect(r.a.fetch(`${ACCOUNT_URL}/v1/checkout`, post)).rejects.toThrow();
    expect(r.sent).toEqual([`POST ${ACCOUNT_URL}/v1/checkout`]);
    expect(r.a.now).toBe(LEGACY_ACCOUNT_URL);
  });

  it('tells the two apart on real connections', async () => {
    let got = 0;
    const server = createServer((req) => { got += 1; req.socket.destroy(); });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const cut: unknown = await fetch(at, post).catch((e: unknown) => e);
    expect(got).toBe(1);
    expect(mayGoAgain(post, cut)).toBe(false);
    await new Promise((done) => server.close(done));
    const refused: unknown = await fetch(at, post).catch((e: unknown) => e);
    expect(mayGoAgain(post, refused)).toBe(true);
    expect(mayGoAgain(undefined, cut)).toBe(true);
  });
});

it('the window may open its live connection at both addresses', () => {
  const page = readFileSync(join(import.meta.dirname, '../../../renderer/index.html'), 'utf8');
  const sockets = /connect-src ([^;]*);/.exec(page)![1]!.split(' ');
  for (const url of [ACCOUNT_URL, LEGACY_ACCOUNT_URL]) expect(sockets).toContain(`wss://${new URL(url).host}`);
});
