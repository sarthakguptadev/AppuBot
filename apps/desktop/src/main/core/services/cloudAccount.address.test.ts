/**
 * The cloud's second address (cloudAddress.ts) as the account uses it: on a network that lets nothing through to
 * appu.bot, reads, a change and the live connection's ticket all go to the other one, and the sign-in and account pages
 * open there; both failing is said; and a
 * backend the app was pointed at is asked at its own address alone.
 */
import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACCOUNT_URL, LEGACY_ACCOUNT_URL } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { CloudFakeBackend } from './cloudFake';

let root: string;
let fake: CloudFakeBackend;
let core: Core | null = null;
let open: string[];
const pages: string[] = [];
const asked: string[] = [];

/** the backend at whichever of the `open` addresses is asked; the rest of the web answers */
const network: typeof fetch = async (input, init) => {
  const url = String(input);
  asked.push(url);
  const at = [ACCOUNT_URL, LEGACY_ACCOUNT_URL, 'https://own.test'].find((x) => url.startsWith(`${x}/`));
  if (!at) return new Response('{}');
  if (!open.includes(at)) throw new TypeError('fetch failed', { cause: Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' }) });
  const path = url.slice(at.length);
  if (path === '/v1/brain/ticket') return new Response(JSON.stringify({ ticket: 't1', expiresAt: 1 }));
  return fake.fetch(`https://cloud.test${path}`, init);
};

const start = async (backend?: string) => {
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: (url) => { pages.push(url); }, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    cloudFetch: network, ...(backend ? { cloudBackendUrl: backend } : {}),
  });
  await core.start();
  return core.services.cloudAccount;
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'appubot-address-'));
  fake = new CloudFakeBackend({ state: 'no-plan', pairing: async () => { throw new Error('no computer'); }, publicUrl: () => 'http://127.0.0.1:1' });
  asked.length = 0;
  pages.length = 0;
});
afterEach(async () => {
  await core?.stop();
  core = null;
  fake.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it('appu.bot blocked: the sign-in, the account and the live connection’s ticket go to the other address', async () => {
  open = [LEGACY_ACCOUNT_URL];
  const acc = await start();
  const { state } = await acc.startSignIn();
  await acc.finishSignIn({ code: 'the-code', state });
  const v = await acc.refresh();
  expect(v).toMatchObject({ signedIn: true });
  expect(v.error).toBeUndefined();
  expect(v.networkBlocks).toBeUndefined();
  expect((await acc.wire.ticket()).url).toBe('wss://account.appubot.com/v1/brain/gw/ws?ticket=t1');
});

it('the sign-in and account pages open at the address that answers, found out before the browser is', async () => {
  open = [LEGACY_ACCOUNT_URL];
  let acc = await start();
  const { state, url } = await acc.startSignIn();
  expect(pages).toEqual([url]);
  expect(url).toMatch(/^https:\/\/account\.appubot\.com\/sign-in\?challenge=/);
  expect(new URL(url).searchParams.get('redirect')).toBe('appubot://cloud/signed-in');
  await acc.finishSignIn({ code: 'the-code', state });
  await acc.accountPage();
  expect(pages[1]).toBe(`${LEGACY_ACCOUNT_URL}/account`);

  // the other one stopped answering since, and appu.bot is back
  await acc.signOut();
  await core!.stop();
  open = [ACCOUNT_URL];
  acc = await start();
  expect((await acc.startSignIn()).url).toMatch(/^https:\/\/appu\.bot\/app\/sign-in\?/);
});

it('both blocked: the account says the network may block AppuBot, until an address answers', async () => {
  open = [ACCOUNT_URL];
  const acc = await start();
  const { state } = await acc.startSignIn();
  await acc.finishSignIn({ code: 'the-code', state });
  await acc.refresh();
  open = [];
  expect(await acc.refresh()).toMatchObject({ signedIn: true, networkBlocks: true, error: 'This network may block AppuBot. Try another network.' });
  open = [ACCOUNT_URL];
  const v = await acc.refresh();
  expect(v.networkBlocks).toBeUndefined();
  expect(v.error).toBeUndefined();
});

it('pointed at a backend of its own, that one alone is asked', async () => {
  open = [ACCOUNT_URL, LEGACY_ACCOUNT_URL];
  const acc = await start('https://own.test');
  const { state } = await acc.startSignIn();
  await expect(acc.finishSignIn({ code: 'the-code', state })).rejects.toThrow();
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.filter((u) => u.startsWith(ACCOUNT_URL) || u.startsWith(LEGACY_ACCOUNT_URL))).toEqual([]);
});
