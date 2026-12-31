/**
 * Giving up on a relay or a computer that takes the connection and then never answers, with the `ws` sockets the
 * desktop and server apps dial with: closing such a socket raises an 'error' on it, which must never end the process.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { RelaySession, closeRelaySessions, type RelaySessionOptions, type RelayTransportCtor } from '@appubot/client';
import { toBase64Url } from '@appubot/protocol';
import { createCore } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const macKey = new Uint8Array(32).fill(7);
const WebSocketImpl = WebSocket as unknown as RelayTransportCtor;
const settled = () => new Promise((r) => setTimeout(r, 50));

let server: Server;
let url = '';
const taken: Socket[] = [];
const uncaught: unknown[] = [];
const onUncaught = (e: unknown) => { uncaught.push(e); };

beforeEach(async () => {
  uncaught.length = 0;
  process.on('uncaughtException', onUncaught);
  // it takes the connection and never answers the upgrade
  server = createServer((s) => { s.on('error', () => undefined); taken.push(s); });
  await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
  url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => {
  closeRelaySessions();
  for (const s of taken.splice(0)) s.destroy();
  await new Promise((r) => { server.close(r); });
  process.off('uncaughtException', onUncaught);
});

const until = async (test: () => boolean) => {
  const end = Date.now() + 10_000;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); }
};

describe('a dial nothing answers', () => {
  const dials: [string, () => Partial<RelaySessionOptions>][] = [
    ['through the relay', () => ({ connectId: 'abcdefghijklmnopqrstuvwxyz', relayUrl: url })],
    ['straight to the computer', () => ({ direct: `${url}/secure` })],
  ];

  it.each(dials)('times out with a plain error, %s', async (_name, where) => {
    const s = new RelaySession({ macKey, WebSocketImpl, readyTimeoutMs: 100, ...where() });
    await expect(s.ready).rejects.toMatchObject({ code: 'connect_failed' });
    await settled();
    expect(s.state).toBe('closed');
    expect(uncaught).toEqual([]);
  });

  it.each(dials)('can be closed meanwhile, %s', async (_name, where) => {
    const s = new RelaySession({ macKey, WebSocketImpl, ...where() });
    await until(() => taken.length === 1);
    s.close();
    await expect(s.ready).rejects.toMatchObject({ code: 'closed' });
    await settled();
    expect(uncaught).toEqual([]);
  });

  it('is an answer to a bot reading a linked computer’s files, not the end of the app', async () => {
    const root = mkdtempSync(join(tmpdir(), 'appubot-dial-'));
    const core = createCore({
      paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => new FakeRuntime(hooks),
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
      version: '0.0.0-test', hostName: 'reader', log: silentLogger, validate: true, port: 0, quiet: true,
      computerBackends: () => [], helperTransport: () => null,
      connect: { relayUrl: url, spreadMs: 0 },
    });
    try {
      await core.start();
      core.services.macFiles.link({ linkId: 'l1', token: 't1', connectId: 'abcdefghijklmnopqrstuvwxyz', connectKey: toBase64Url(macKey), name: 'Ada’s MacBook Pro' });
      const before = taken.length;
      const answer = core.services.macFiles.check();
      await until(() => taken.length > before);
      closeRelaySessions();
      expect(await answer).toMatchObject({ ok: false });
      await settled();
      expect(uncaught).toEqual([]);
    } finally {
      await core.stop();
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
