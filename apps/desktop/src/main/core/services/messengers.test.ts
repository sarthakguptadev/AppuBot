/**
 * The bots' Slack and Discord accounts, with a fake service: who may talk (and who waits), where messages go, the
 * reply going back where it was asked, questions and approvals as buttons, sign-in and connection failures.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { SignInError, type Button, type Inbound, type MessengerTransport, type OutFile, type Place, type TransportDeps } from './messengers';
import { fromSlack } from './slackClient';

class FakeTransport implements MessengerTransport {
  readonly uploadMax = 1000;
  sent: { place: Place; text: string }[] = [];
  buttons: { place: Place; text: string; buttons: Button[] }[] = [];
  finished: { ref: string; text: string }[] = [];
  files: OutFile[] = [];
  work: [string, boolean][] = [];
  stopped = false;
  constructor(readonly tokens: Record<string, string>, readonly deps: TransportDeps, private fail?: unknown) {}
  async start() { if (this.fail) throw this.fail; this.deps.events.status('connected'); return { handle: 'ledger', place: 'Acme' }; }
  async stop() { this.stopped = true; }
  async sendText(place: Place, text: string) { this.sent.push({ place, text }); }
  async sendFile(_p: Place, f: OutFile) { this.files.push(f); }
  async sendButtons(place: Place, text: string, buttons: Button[]) { this.buttons.push({ place, text, buttons }); return `m${this.buttons.length}`; }
  async finishButtons(_p: Place, ref: string, text: string) { this.finished.push({ ref, text }); }
  working(p: Place, on: boolean) { this.work.push([p.conv, on]); }
  async openDm(userId: string) { return `dm-${userId}`; }
  say(m: Partial<Inbound> & { text: string; user?: Inbound['user'] }) {
    this.deps.events.message({ place: { conv: 'C1', replyTo: '100', thread: '100' }, user: { id: 'U1', name: 'Asha' }, files: [], ...m });
  }
}

let core: Core;
let root: string;
let bot: Bot;
let fail: unknown;
let runtime: FakeRuntime;
const made: FakeTransport[] = [];
/** the Slack account's client now (Discord's are made and dropped on the way) */
const last = () => made.filter((t) => t.tokens.app)[made.filter((t) => t.tokens.app).length - 1]!;
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-messengers-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
  runtime.reply = (text) => (text.includes('2+2') ? 'Four.' : undefined);
  const fake = (tokens: Record<string, string>, deps: TransportDeps) => { const t = new FakeTransport(tokens, deps, fail); made.push(t); return t; };
  core.services.messengers.transports = { slack: fake, discord: fake };
  core.services.messengers.retryDelays = [];
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

beforeEach(() => { fail = undefined; });

describe('adding and signing in', () => {
  it('starts without tokens, asks for them and never shows them', async () => {
    const m = core.services.messengers.add({ kind: 'slack', botId: bot.id });
    expect(m).toMatchObject({ kind: 'slack', botId: bot.id, enabled: false, status: 'needs-sign-in', signedIn: false, allowed: [], pending: [] });
    expect(() => core.services.messengers.add({ kind: 'slack', botId: bot.id })).toThrow();
    // one token of two is not enough to connect
    const half = await core.services.messengers.configure({ id: m.id, tokens: { bot: 'xoxb-1' } });
    expect(half).toMatchObject({ status: 'needs-sign-in', signedIn: false });
    const on = await core.services.messengers.configure({ id: m.id, tokens: { app: 'xapp-1' } });
    expect(on).toMatchObject({ enabled: true, status: 'connected', signedIn: true, handle: 'ledger', place: 'Acme' });
    expect(JSON.stringify(core.services.messengers.list())).not.toContain('xoxb-1');
    expect(last().tokens).toEqual({ bot: 'xoxb-1', app: 'xapp-1' });
  });

  it('refuses a token another account already uses', async () => {
    const d = core.services.messengers.add({ kind: 'discord', botId: bot.id });
    await expect(core.services.messengers.configure({ id: d.id, tokens: { bot: 'xoxb-1' } })).rejects.toThrow();
    await core.services.messengers.remove(d.id);
  });

  it('waits for new tokens when the service refuses them, and says why', async () => {
    const d = core.services.messengers.add({ kind: 'discord', botId: bot.id });
    fail = new SignInError('refused');
    const m = await core.services.messengers.configure({ id: d.id, tokens: { bot: 'a.b.c' } });
    expect(m).toMatchObject({ status: 'needs-sign-in', error: 'refused', signedIn: true });
    fail = new Error('network down');
    const again = await core.services.messengers.configure({ id: d.id, enabled: true });
    expect(again).toMatchObject({ status: 'error', error: 'network down' });
    const off = await core.services.messengers.configure({ id: d.id, enabled: false });
    expect(off.status).toBe('stopped');
    await core.services.messengers.remove(d.id);
    expect(core.services.messengers.list().map((x) => x.kind)).toEqual(['slack']);
  });
});

describe('who may talk', () => {
  it('keeps a stranger waiting, tells them once, and lets them in on the owner\'s word', async () => {
    const id = core.services.messengers.list()[0]!.id;
    const tr = last();
    tr.say({ text: 'hi there' });
    tr.say({ text: 'hello?' });
    await settle();
    expect(tr.sent.map((s) => s.text)).toEqual([expect.stringContaining('private')]);
    expect(core.services.messengers.list()[0]!.pending).toEqual([{ id: 'U1', name: 'Asha', text: 'hi there', at: expect.any(Number) }]);
    const m = await core.services.messengers.answer({ id, userId: 'U1', allow: true });
    expect(m.allowed).toEqual([{ id: 'U1', name: 'Asha' }]);
    expect(m.pending).toEqual([]);
    await settle();
    expect(tr.sent[1]).toEqual({ place: { conv: 'C1' }, text: expect.stringContaining('You\'re in') });
  });

  it('turns someone away without telling them', async () => {
    const id = core.services.messengers.list()[0]!.id;
    const tr = last();
    tr.say({ text: 'me too', user: { id: 'U2', name: 'Ravi' } });
    await settle();
    const before = tr.sent.length;
    const m = await core.services.messengers.answer({ id, userId: 'U2', allow: false });
    expect(m.pending).toEqual([]);
    expect(m.allowed.map((a) => a.id)).toEqual(['U1']);
    await settle();
    expect(tr.sent.length).toBe(before);
  });
});

describe('talking', () => {
  it('sends the message to the bot\'s current chat and answers in the same thread', async () => {
    const tr = last();
    tr.sent.length = 0;
    tr.say({ text: 'what is 2+2?' });
    await settle();
    const thread = core.services.threads.chatFor(bot.id);
    const msgs = core.services.threads.messages(thread.id);
    const asked = msgs.find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text === 'what is 2+2?'));
    expect(asked?.via).toBe('channel');
    expect(tr.work).toContainEqual(['C1', true]);
    for (let i = 0; i < 50 && !tr.sent.length; i++) await settle();
    expect(tr.sent[0]).toEqual({ place: { conv: 'C1', replyTo: '100', thread: '100' }, text: 'Four.' });
    expect(tr.work).toContainEqual(['C1', false]);
  });

  it('asks for approval with buttons, and a press answers it', async () => {
    const tr = last();
    tr.buttons.length = 0;
    tr.say({ text: 'run the tool' });
    for (let i = 0; i < 50 && !tr.buttons.length; i++) await settle();
    const card = tr.buttons[0]!;
    expect(card.buttons.map((b) => b.data)).toEqual(['p:allow', 'p:deny']);
    // a stranger's press does nothing
    tr.deps.events.button({ place: { conv: 'C1' }, user: { id: 'U9' }, data: 'p:allow', ref: 'm1' });
    await settle();
    expect(tr.finished).toEqual([]);
    tr.deps.events.button({ place: { conv: 'C1' }, user: { id: 'U1' }, data: 'p:allow', ref: 'm1' });
    for (let i = 0; i < 50 && !tr.finished.length; i++) await settle();
    expect(tr.finished[0]).toEqual({ ref: 'm1', text: expect.stringContaining('Allowed') });
    expect(core.services.chat.listPermissions()).toEqual([]);
  });

  it('a stopped account hears nothing and its socket closes', async () => {
    const id = core.services.messengers.list()[0]!.id;
    const tr = last();
    await core.services.messengers.configure({ id, enabled: false });
    expect(tr.stopped).toBe(true);
    expect(core.services.messengers.list()[0]!.status).toBe('stopped');
    await core.services.messengers.configure({ id, enabled: true });
    expect(last()).not.toBe(tr);
  });
});

describe('Slack text', () => {
  it('reads Slack\'s escaped links and symbols as plain words', () => {
    expect(fromSlack('see <https://a.b|the doc> &amp; <https://c.d> 1 &lt; 2')).toBe('see the doc (https://a.b) & https://c.d 1 < 2');
  });
});
