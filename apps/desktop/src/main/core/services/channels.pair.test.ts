/**
 * Pairing a Telegram account with `/pair <code>`: the right code lets that account in; wrong codes are counted, per
 * account and in all, so the six digits can't be walked through. An account that got it wrong
 * PAIR_TRIES_PER_ACCOUNT times isn't heard for pairing any more, right or wrong; after PAIR_TRIES_TOTAL wrong codes in all
 * the code stops working until the bot starts again (the person can still let anyone in from Settings › Channels).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { PAIR_TRIES_PER_ACCOUNT, PAIR_TRIES_TOTAL } from './telegramShared';

const roots: string[] = [];
const cores: Core[] = [];
/** the secret Telegram would send back with each delivery (the last webhook set) */
let webhookSecret = '';

/** Telegram's API, faked: what a webhook setup and a reply need */
const telegramFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const method = /api\.telegram\.org\/bot[^/]+\/(\w+)/.exec(url)?.[1];
  if (!method) throw new Error(`unexpected fetch ${url}`);
  let params: Record<string, unknown> = {};
  try { params = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}; } catch { /* multipart */ }
  if (method === 'setWebhook') webhookSecret = String(params.secret_token);
  const result = method === 'getMe' ? { id: 7, is_bot: true, first_name: 'Ledger', username: 'ledger_bot' }
    : method === 'getWebhookInfo' ? { url: '', has_custom_certificate: false, pending_update_count: 0 }
      : method === 'sendMessage' ? { message_id: 1, date: 0, chat: { id: Number(params.chat_id) || 1, type: 'private' }, text: '' }
        : true;
  return new Response(JSON.stringify({ ok: true, result }), { status: 200, headers: { 'content-type': 'application/json' } });
}) as typeof fetch;

afterAll(async () => {
  for (const c of cores) await c.stop();
  for (const r of roots) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A cloud computer with one Telegram bot on a webhook, and a way to deliver what someone writes to it. */
async function setup() {
  const root = mkdtempSync(join(tmpdir(), 'appubot-pair-'));
  roots.push(root);
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'AppuBot Cloud', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    fetch: telegramFetch,
    cloud: { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 3 },
  });
  cores.push(core);
  await core.start();
  const channels = core.services.channels;
  const bot = core.services.bots.list()[0]!;
  const ch = channels.add({ botId: bot.id });
  await channels.configure({ id: ch.id, token: '123:abc', enabled: true });
  const base = `http://127.0.0.1:${core.gateway.port}`;
  let updateId = 0;
  const say = async (from: number, text: string) => {
    updateId++;
    const update = { update_id: updateId, message: { message_id: updateId, date: 1, chat: { id: from, type: 'private' }, from: { id: from, is_bot: false, first_name: `P${from}` }, text } };
    const r = await fetch(`${base}/telegram/${ch.id}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': webhookSecret }, body: JSON.stringify(update) });
    expect(r.status).toBeLessThan(300);
  };
  const state = () => channels.list().find((c) => c.id === ch.id)!;
  return { core, ch, say, state };
}

/** a six-digit code that isn't `code` */
const wrong = (code: string, n: number) => String((Number(code) + 1 + n) % 1_000_000).padStart(6, '0');

describe('Telegram pairing codes', () => {
  it('lets in the account that sends the right code, and the code changes after', async () => {
    const { say, state } = await setup();
    const code = state().pairingCode!;
    expect(code).toMatch(/^\d{6}$/);
    await say(501, `/pair ${code}`);
    expect(state().allowedUsers).toEqual(['501']);
    expect(state().pairingCode).toMatch(/^\d{6}$/);
    expect(state().pairingCode).not.toBe(code);
  });

  it(`stops hearing an account for pairing after ${PAIR_TRIES_PER_ACCOUNT} wrong codes, even when it then sends the right one`, async () => {
    const { say, state } = await setup();
    const code = state().pairingCode!;
    for (let i = 0; i < PAIR_TRIES_PER_ACCOUNT; i++) await say(666, `/pair ${wrong(code, i)}`);
    await say(666, `/pair ${code}`);
    expect(state().allowedUsers).toEqual([]);
    // the code still works for the person it was meant for
    expect(state().pairingCode).toBe(code);
    await say(501, `/pair ${code}`);
    expect(state().allowedUsers).toEqual(['501']);
  });

  it(`closes pairing by code after ${PAIR_TRIES_TOTAL} wrong codes in all, until the bot starts again`, async () => {
    const { core, ch, say, state } = await setup();
    const code = state().pairingCode!;
    // many accounts, each under its own limit
    for (let i = 0; i < PAIR_TRIES_TOTAL; i++) await say(1000 + Math.floor(i / (PAIR_TRIES_PER_ACCOUNT - 1)), `/pair ${wrong(code, i)}`);
    expect(state().pairingCode).toBeUndefined();
    await say(501, `/pair ${code}`);
    expect(state().allowedUsers).toEqual([]);
    // they wait for the person, who can still let them in from Settings
    expect((state().pending ?? []).map((r) => r.id)).toContain('501');
    // the bot started again: a new code, and a fresh count
    await core.services.channels.configure({ id: ch.id, enabled: false });
    await core.services.channels.configure({ id: ch.id, enabled: true });
    const next = state().pairingCode!;
    expect(next).toMatch(/^\d{6}$/);
    await say(502, `/pair ${next}`);
    expect(state().allowedUsers).toEqual(['502']);
  });
});
