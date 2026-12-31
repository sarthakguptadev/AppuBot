import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { LiveCallEvent } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { RpcError, silentLogger, type Logger } from '../util';
import { codexVersionOf, friendly, httpStatusOf, planHasRealtime, voicePrompt } from './liveCall';

/** A stand-in for `codex`: `--version`, and an app-server speaking just enough of the protocol, writing down what it was asked. */
const FAKE = String.raw`
const fs = require('node:fs');
const log = (o) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(o) + '\n');
const args = process.argv.slice(2);
if (args[0] === '--version') { process.stdout.write('codex-cli ' + (process.env.FAKE_VERSION || '0.174.0') + '\n'); process.exit(0); }
log({ args });
const send = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
let buf = '';
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const m = JSON.parse(line);
    if (m.id === undefined) { log({ note: m.method }); continue; }
    log({ method: m.method, params: m.params });
    const p = m.params || {};
    switch (m.method) {
      case 'initialize': send({ id: m.id, result: { userAgent: 'fake' } }); break;
      case 'account/read': send({ id: m.id, result: process.env.FAKE_SIGNED_OUT ? { account: null, requiresOpenaiAuth: true } : { account: { type: 'chatgpt', email: 'a@b.c', planType: process.env.FAKE_PLAN || 'plus' }, requiresOpenaiAuth: true } }); break;
      case 'thread/realtime/listVoices': send({ id: m.id, result: { voices: { v1: ['juniper', 'sol', 'cove', 'Bad Voice'], v2: ['alloy', 'marin'], v3: ['marin', 'juniper', 'Bad Voice'], defaultV1: 'cove', defaultV2: 'marin' } } }); break;
      case 'thread/start': send({ id: m.id, result: { thread: { id: 't1' } } }); break;
      case 'thread/realtime/start':
        send({ id: m.id, result: {} });
        // the real one refuses a voice its kind of call doesn't have
        if (p.voice && !['juniper', 'sol', 'cove'].includes(p.voice)) { send({ method: 'thread/realtime/error', params: { threadId: 't1', message: 'realtime voice is not supported for v1' } }); break; }
        if (process.env.FAKE_REFUSE) { send({ method: 'thread/realtime/error', params: { threadId: 't1', message: process.env.FAKE_REFUSE === '404' ? 'unexpected status 404 Not Found: https://chatgpt.com/backend-api/codex/realtime/calls' : 'unexpected status ' + process.env.FAKE_REFUSE + ' Unauthorized' } }); break; }
        send({ method: 'thread/realtime/started', params: { threadId: 't1', realtimeSessionId: 's1', version: 'v3' } });
        send({ method: 'thread/realtime/sdp', params: { threadId: 'other', sdp: 'not ours' } });
        send({ method: 'thread/realtime/sdp', params: { threadId: 't1', sdp: 'answer to ' + p.transport.sdp } });
        setTimeout(() => {
          send({ method: 'turn/started', params: { threadId: 't1', turn: { id: 'turn-9' } } });
          send({ method: 'thread/realtime/transcript/delta', params: { threadId: 't1', role: 'user', delta: 'What is ' } });
          send({ method: 'thread/realtime/transcript/done', params: { threadId: 't1', role: 'user', text: 'What is on today?' } });
        }, 20);
        break;
      case 'thread/realtime/appendSpeech':
        send({ id: m.id, result: {} });
        send({ method: 'thread/realtime/transcript/done', params: { threadId: 't1', role: 'assistant', text: p.text } });
        break;
      case 'thread/realtime/stop': send({ id: m.id, result: {} }); send({ method: 'thread/realtime/closed', params: { threadId: 't1', reason: 'stopped' } }); break;
      default: send({ id: m.id, result: {} });
    }
  }
});
`;

let root: string;
let core: Core;
let logFile: string;
const events: LiveCallEvent[] = [];
const warned: string[] = [];
const log: Logger = { ...silentLogger, warn: (msg) => { warned.push(msg); } };

async function boot(env: Record<string, string> = {}, command = process.execPath) {
  const dataDir = join(root, 'data');
  const fake = join(root, 'fake-codex.cjs');
  writeFileSync(fake, FAKE);
  logFile = join(root, 'codex.log');
  writeFileSync(logFile, '');
  core = createCore({
    paths: { dataDir, botsRoot: join(root, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined,
    openTerminal: () => undefined,
    nativeNotify: () => undefined,
    version: '0.0.0-test',
    hostName: 'test-mac',
    log,
    validate: true,
    port: 0,
    quiet: true,
    computerBackends: () => [],
    helperTransport: () => null,
    liveCodex: { command, args: [fake], env: { ...process.env, FAKE_LOG: logFile, ...env } },
  });
  core.ctx.bus.on((e) => { if (e.event === 'liveCall.event') events.push(e.payload as LiveCallEvent); });
  await core.start();
  return core.services.liveCall;
}

/** what the fake was asked, in order */
const asked = (): { args?: string[]; method?: string; note?: string; params?: Record<string, unknown> }[] =>
  readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const until = async (fn: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!fn()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'appubot-live-')); events.length = 0; warned.length = 0; });
afterEach(async () => { await core?.stop(); rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

describe('LiveCallService', () => {
  it('reads the version Codex prints', () => {
    expect(codexVersionOf('codex-cli 0.174.0\n')).toBe('0.174.0');
    expect(codexVersionOf('nothing')).toBeUndefined();
  });

  it('is available with a new enough Codex, and lists the voices a call can be given: none from 0.174.0 on', async () => {
    let live = await boot({ FAKE_VERSION: '0.154.0' });
    expect(await live.status()).toEqual({ available: true, codexVersion: '0.154.0', voices: ['juniper', 'sol', 'cove'] });
    await core.stop();
    live = await boot({ FAKE_VERSION: '0.173.0' });
    expect((await live.status()).voices).toEqual(['juniper', 'sol', 'cove']);
    await core.stop();
    live = await boot();
    expect(await live.status()).toEqual({ available: true, codexVersion: '0.174.0', voices: [] });
  });

  it('starts a call in the voice picked, and in Codex’s own where Codex doesn’t have it or takes none', async () => {
    for (const [FAKE_VERSION, liveVoice, voice] of [['0.173.0', 'juniper', 'juniper'], ['0.173.0', 'marin', undefined], ['0.173.0', undefined, undefined], ['0.174.0', 'juniper', undefined]] as const) {
      const live = await boot({ FAKE_VERSION });
      core.services.settings.update({ voice: { ...core.services.settings.get().voice, liveVoice } });
      expect((await live.start({ botId: core.services.bots.list()[0]!.id, sdp: 'o' })).sdp).toBe('answer to o');
      expect(asked().find((l) => l.method === 'thread/realtime/start')!.params!.voice).toBe(voice);
      // the voice of the person's ChatGPT account is theirs
      expect(asked().some((l) => l.method?.startsWith('account/voiceSettings'))).toBe(false);
      await core.stop();
    }
  });

  it('says why not with an old Codex, or none', async () => {
    let live = await boot({ FAKE_VERSION: '0.153.0' });
    let st = await live.status();
    expect(st.available).toBe(false);
    expect(st).toMatchObject({ reason: 'Update Codex to 0.154.0', codexVersion: '0.153.0' });
    await core.stop();
    live = await boot({}, join(root, 'no-such-codex'));
    st = await live.status();
    expect(st.available).toBe(false);
    expect(st.reason).toBe('Install Codex');
  });

  it('connects a call: Codex locked down, the offer answered, your words heard, the bot spoken, its own turns stopped', async () => {
    const live = await boot();
    const bot = core.services.bots.list()[0]!;
    const { callId, sdp } = await live.start({ botId: bot.id, sdp: 'offer-sdp' });
    expect(sdp).toBe('answer to offer-sdp');
    await until(() => events.some((e) => e.kind === 'heard' && e.final));
    expect(events.filter((e) => e.kind === 'heard')).toEqual([
      { callId, kind: 'heard', text: 'What is ', final: false },
      { callId, kind: 'heard', text: 'What is on today?', final: true },
    ]);
    const log = asked();
    const args = log.filter((l) => l.args).at(-1)!.args!;
    for (const off of ['mcp_servers={}', 'web_search="disabled"', 'features.apps=false', 'features.plugins=false', 'features.shell_tool=false']) expect(args).toContain(off);
    expect(log.find((l) => l.method === 'initialize')!.params).toMatchObject({ capabilities: { experimentalApi: true } });
    expect(log.find((l) => l.method === 'thread/start')!.params).toMatchObject({ ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never' });
    const start = log.find((l) => l.method === 'thread/realtime/start')!.params!;
    expect(start).toMatchObject({ threadId: 't1', outputModality: 'audio', clientManagedHandoffs: true, includeStartupContext: false, transport: { type: 'webrtc', sdp: 'offer-sdp' } });
    expect(start.prompt).toBe(voicePrompt(bot.name));
    await until(() => asked().some((l) => l.method === 'turn/interrupt'));
    expect(asked().find((l) => l.method === 'turn/interrupt')!.params).toEqual({ threadId: 't1', turnId: 'turn-9' });

    await live.speak(callId, 'You have two meetings.');
    expect(asked().find((l) => l.method === 'thread/realtime/appendSpeech')!.params).toEqual({ threadId: 't1', text: 'You have two meetings.' });
    await until(() => events.some((e) => e.kind === 'said'));
    expect(events.find((e) => e.kind === 'said')).toEqual({ callId, kind: 'said', text: 'You have two meetings.', final: true });

    await live.stop(callId);
    expect(events.at(-1)).toMatchObject({ callId, kind: 'closed' });
    await expect(live.speak(callId, 'again')).rejects.toBeInstanceOf(RpcError);
  });

  it('refuses a call when Codex is signed out, or when OpenAI turns it away', async () => {
    let live = await boot({ FAKE_SIGNED_OUT: '1' });
    const bot = () => core.services.bots.list()[0]!.id;
    await expect(live.start({ botId: bot(), sdp: 'o' })).rejects.toThrow('Sign in to Codex');
    await core.stop();
    live = await boot({ FAKE_REFUSE: '401' });
    await expect(live.start({ botId: bot(), sdp: 'o' })).rejects.toThrow('Sign in to Codex');
    expect(events.filter((e) => e.kind !== 'error')).toEqual([]);
  });

  it('says a free ChatGPT plan has no live calls, and refuses its call before starting one', async () => {
    const live = await boot({ FAKE_PLAN: 'free' });
    expect(await live.status()).toEqual({ available: false, reason: 'Needs a paid ChatGPT plan', codexVersion: '0.174.0', voices: [] });
    await expect(live.start({ botId: core.services.bots.list()[0]!.id, sdp: 'o' })).rejects.toThrow('Needs a paid ChatGPT plan');
    expect(asked().some((l) => l.method === 'thread/realtime/start')).toBe(false);
    expect(warned).toContain('live call: not started: Needs a paid ChatGPT plan');
  });

  it('says the plan has no live calls when OpenAI answers the start with a 404, and logs why', async () => {
    const live = await boot({ FAKE_REFUSE: '404' });
    await expect(live.start({ botId: core.services.bots.list()[0]!.id, sdp: 'o' })).rejects.toThrow('Needs a paid ChatGPT plan');
    expect(warned).toEqual(['live call: not started (status 404): Needs a paid ChatGPT plan']);
  });

  it('reads plan refusals as the plan (a workspace that turned voice off as not on it), and finds their status', () => {
    expect(planHasRealtime('free')).toBe(false);
    for (const plan of ['plus', 'pro', 'team', undefined]) expect(planHasRealtime(plan)).toBe(true);
    for (const m of ['unexpected status 404 Not Found: https://chatgpt.com/backend-api/codex/realtime/calls', '402 Payment Required'])
      expect(friendly(m)).toBe('Needs a paid ChatGPT plan');
    expect(friendly('unexpected status 403 Forbidden')).toBe('Not on your ChatGPT plan');
    expect(friendly('unexpected status 401 Unauthorized')).toBe('Sign in to Codex');
    expect(friendly('socket hang up')).toBe('Call failed: socket hang up');
    expect(httpStatusOf('unexpected status 404 Not Found: https://chatgpt.com/x')).toBe(404);
    expect(httpStatusOf('402 Payment Required')).toBe(402);
    expect(httpStatusOf('socket hang up')).toBeUndefined();
  });

  it('ends the last call when a new one starts', async () => {
    const live = await boot();
    const botId = core.services.bots.list()[0]!.id;
    const first = await live.start({ botId, sdp: 'one' });
    const second = await live.start({ botId, sdp: 'two' });
    expect(second.callId).not.toBe(first.callId);
    expect(events.find((e) => e.callId === first.callId && e.kind === 'closed')).toBeTruthy();
    await expect(live.speak(first.callId, 'hi')).rejects.toBeInstanceOf(RpcError);
    await live.speak(second.callId, 'hi');
  });
});
