/**
 * A Mac that chose "Only in the cloud" in an older version (`settings.cloudOnly: true`, gone since): on its next launch
 * the saved choice is dropped and this computer runs its bots as before, with a cloud computer that can work: its
 * routines run and its Telegram bots listen. Nothing about a routine or a channel is changed. The account is the fake
 * backend (`cloudFake.ts`), Telegram a fake `deps.fetch`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { CloudFakeBackend } from './cloudFake';

const TOKEN = '123456789:AAHq8f9VQ1x7Yz2kLmNoPqRsTuVwXyZ01234';
const tg: string[] = [];
let mac: Core;
let runtime: FakeRuntime;
let fake: CloudFakeBackend;
let root: string;
let bot: Bot;

const until = async (ok: () => boolean, ms = 15_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!ok()) { if (Date.now() > end) throw new Error('timed out waiting'); await new Promise((r) => setTimeout(r, 20)); }
};

/** Telegram, answering every call (getUpdates slowly, as long polling does) */
const telegramFetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = /api\.telegram\.org\/bot[^/]+\/(\w+)/.exec(url)?.[1];
  if (!method) throw new Error(`unexpected fetch ${url}`);
  tg.push(method);
  if (method === 'getUpdates') await new Promise((r) => setTimeout(r, 50));
  const result = method === 'getMe' ? { id: 7, is_bot: true, first_name: 'Ledger', username: 'ledger_bot' }
    : method === 'getWebhookInfo' ? { url: '', has_custom_certificate: false, pending_update_count: 0 }
      : method === 'getUpdates' ? [] : true;
  return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

const settingsFile = () => join(root, 'data', 'settings.json');

function launch(): Core {
  return createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'Sarthak’s Mac', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    cloudBackendUrl: 'https://cloud.test/', cloudFetch: fake.fetch, fetch: telegramFetch,
  });
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-cloud-only-'));
  fake = new CloudFakeBackend({ state: 'running', onChange: () => { void mac?.services.cloudAccount.refresh().catch(() => undefined); } });
  // the older version: a Telegram bot set up, and "Only in the cloud" chosen
  mac = launch();
  await mac.start();
  await mac.services.channels.configure({ id: 'telegram', token: TOKEN, enabled: true, botId: mac.services.bots.list()[0]!.id });
  mac.services.settings.update({ onboarded: true });
  await mac.stop();
  writeFileSync(settingsFile(), JSON.stringify({ ...JSON.parse(readFileSync(settingsFile(), 'utf8')), cloudOnly: true }));
  // the next launch, with a cloud computer that can work
  tg.length = 0;
  mac = launch();
  await mac.start();
  bot = mac.services.bots.list()[0]!;
  runtime.reply = () => 'done';
  const acc = mac.services.cloudAccount;
  const { state } = await acc.startSignIn();
  await acc.finishSignIn({ code: 'the-code', state });
  await acc.status(true);
  // what the app's launch does (a quiet core leaves it to the caller)
  await mac.services.channels.start();
});

afterAll(async () => {
  await mac.stop();
  fake.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a Mac that chose "Only in the cloud" before', () => {
  it('drops the saved choice, and saves without it from then on', () => {
    expect('cloudOnly' in mac.services.settings.get()).toBe(false);
    mac.services.settings.update({ theme: 'dark' });
    mac.ctx.store.flush();
    expect('cloudOnly' in JSON.parse(readFileSync(settingsFile(), 'utf8'))).toBe(false);
  });

  it('starts its Telegram bots at launch, as they were', async () => {
    const channels = mac.services.channels;
    await until(() => channels.listening().includes('telegram'));
    expect(tg).toContain('getMe');
    expect(channels.list().find((x) => x.id === 'telegram')).toMatchObject({ enabled: true, botId: bot.id });
  });

  it('runs its routines while the cloud computer can work', async () => {
    const routines = mac.services.routines;
    const r = routines.create({ botId: bot.id, name: 'Brief', prompt: 'Morning brief', schedule: '0 9 * * *', enabled: true, deliverTo: 'thread' });
    const before = runtime.prompts.length;
    routines.due(r.id);
    await until(() => runtime.prompts.length > before);
    expect(routines.list().find((x) => x.id === r.id)?.lastRunAt).toBeGreaterThan(0);
    routines.delete(r.id);
  });
});
