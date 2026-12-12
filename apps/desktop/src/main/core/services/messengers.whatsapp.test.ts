/**
 * A bot's WhatsApp number with a fake client: signing in by QR code or phone code, what counts as signed in, the two
 * ways a number is used (its own, or the owner's own "Message yourself" chat), numbered choices, and signing out.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { SignInError, type Button, type Inbound, type MessengerTransport, type OutFile, type Place, type TransportDeps, type TransportOptions } from './messengers';

class FakeWhatsapp implements MessengerTransport {
  readonly uploadMax = 1000;
  readonly numbered = true;
  sent: { place: Place; text: string }[] = [];
  buttons: { place: Place; text: string; buttons: Button[] }[] = [];
  stopped = false;
  constructor(readonly deps: TransportDeps, readonly opts: TransportOptions) {}
  async start() {
    if (this.opts.signIn) this.deps.events.signIn?.(this.opts.signIn.phone ? { pairingCode: 'K7PX2MQA' } : { qr: '2@qr' });
    else this.deps.events.status('connected');
    return this.face();
  }
  face() { return existsSync(join(this.opts.dir, 'creds.json')) ? { handle: '+91 98100 24680', link: 'https://wa.me/919810024680' } : {}; }
  /** the phone scanned the code: the sign-in is saved and the connection opens */
  linked() {
    mkdirSync(this.opts.dir, { recursive: true });
    writeFileSync(join(this.opts.dir, 'creds.json'), JSON.stringify({ me: { id: '919810024680:7@s.whatsapp.net' }, account: { details: 'x' } }));
    this.deps.events.status('connected');
  }
  async stop() { this.stopped = true; }
  async sendText(place: Place, text: string) { this.sent.push({ place, text }); }
  async sendFile(_p: Place, _f: OutFile) {}
  async sendButtons(place: Place, text: string, buttons: Button[]) { this.buttons.push({ place, text, buttons }); return `b${this.buttons.length}`; }
  async finishButtons() {}
  working() {}
  async openDm(userId: string) { return `${userId}@s.whatsapp.net`; }
  say(m: Partial<Inbound> & { text: string }) {
    this.deps.events.message({ place: { conv: '919820012345@s.whatsapp.net', replyTo: 'M1' }, user: { id: '919820012345', name: 'Sarthak' }, files: [], ...m });
  }
}

let core: Core;
let root: string;
let bot: Bot;
let runtime: FakeRuntime;
const made: FakeWhatsapp[] = [];
const last = () => made[made.length - 1]!;
const settle = () => new Promise((r) => setTimeout(r, 20));
const get = (id: string) => core.services.messengers.list().find((m) => m.id === id)!;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-whatsapp-'));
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
  core.services.messengers.transports = { whatsapp: (_tokens, deps, opts) => { const t = new FakeWhatsapp(deps, opts); made.push(t); return t; } };
  core.services.messengers.retryDelays = [];
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('signing in', () => {
  it('starts as a dedicated number, shows a QR code while signing in, and is signed in once the phone links it', async () => {
    const m = core.services.messengers.add({ kind: 'whatsapp', botId: bot.id });
    expect(m).toMatchObject({ kind: 'whatsapp', mode: 'dedicated', status: 'needs-sign-in', signedIn: false });
    expect(m.id.startsWith('wa')).toBe(true);
    // nothing to connect with yet
    expect(await core.services.messengers.configure({ id: m.id, enabled: true })).toMatchObject({ status: 'needs-sign-in', signedIn: false });

    const signing = await core.services.messengers.configure({ id: m.id, signIn: {} });
    expect(signing).toMatchObject({ qr: '2@qr', signedIn: false, enabled: true, status: 'connecting' });
    expect(last().opts).toMatchObject({ mode: 'dedicated', signIn: {}, dir: join(root, 'data', 'whatsapp', m.id) });

    last().linked();
    await settle();
    const done = get(m.id);
    expect(done).toMatchObject({ signedIn: true, status: 'connected', handle: '+91 98100 24680', link: 'https://wa.me/919810024680' });
    expect(done.qr).toBeUndefined();
  });

  it('gives a code to type on the phone for a number', async () => {
    const id = core.services.messengers.list()[0]!.id;
    await core.services.messengers.configure({ id, enabled: false });
    const m = await core.services.messengers.configure({ id, signIn: { phone: '919810024680' } });
    expect(m.pairingCode).toBe('K7PX2MQA');
    expect(last().opts.signIn).toEqual({ phone: '919810024680' });
    last().linked();
    await settle();
  });

  it('a stopped sign-in leaves no code behind', async () => {
    const id = core.services.messengers.list()[0]!.id;
    await core.services.messengers.configure({ id, signIn: {} });
    expect(get(id).qr).toBe('2@qr');
    await core.services.messengers.configure({ id, enabled: false });
    expect(get(id).qr).toBeUndefined();
    await core.services.messengers.configure({ id, enabled: true });
    expect(get(id).status).toBe('connected');
  });
});

describe('a dedicated number', () => {
  it('keeps strangers waiting like the other services and asks with numbered choices', async () => {
    const id = core.services.messengers.list()[0]!.id;
    const tr = last();
    tr.say({ text: 'hello' });
    await settle();
    expect(get(id).pending.map((p) => p.id)).toEqual(['919820012345']);
    await core.services.messengers.answer({ id, userId: '919820012345', allow: true });
    await settle();
    expect(tr.sent.at(-1)).toEqual({ place: { conv: '919820012345@s.whatsapp.net' }, text: expect.stringContaining('You\'re in') });

    tr.say({ text: 'run the tool' });
    for (let i = 0; i < 50 && !tr.buttons.length; i++) await settle();
    expect(tr.buttons[0]!.text).toContain('Reply with a number');
    expect(tr.buttons[0]!.buttons.map((b) => b.data)).toEqual(['p:allow', 'p:deny']);
    tr.deps.events.button({ place: { conv: '919820012345@s.whatsapp.net' }, user: { id: '919820012345' }, data: 'p:allow', ref: 'b1' });
    for (let i = 0; i < 50 && core.services.chat.listPermissions().length; i++) await settle();
    expect(core.services.chat.listPermissions()).toEqual([]);
  });
});

describe('the owner\'s own number', () => {
  it('answers the owner in their own chat, with no waiting list, after switching modes', async () => {
    const id = core.services.messengers.list()[0]!.id;
    const before = made.length;
    const m = await core.services.messengers.configure({ id, mode: 'personal' });
    expect(m).toMatchObject({ mode: 'personal', status: 'connected' });
    expect(made.length).toBe(before + 1);
    const tr = last();
    expect(tr.opts.mode).toBe('personal');
    tr.say({ text: 'what is 2+2?', user: { id: '919810024680', name: 'Me' }, owner: true });
    for (let i = 0; i < 50 && !tr.sent.length; i++) await settle();
    expect(tr.sent[0]).toEqual({ place: { conv: '919820012345@s.whatsapp.net', replyTo: 'M1' }, text: 'Four.' });
    expect(get(id).pending).toEqual([]);
  });
});

describe('signing out', () => {
  it('needs signing in again when WhatsApp signs it out, and forgets the folder when removed', async () => {
    const id = core.services.messengers.list()[0]!.id;
    const dir = join(root, 'data', 'whatsapp', id);
    rmSync(join(dir, 'creds.json'));
    last().deps.events.failed(new SignInError('signed out'));
    await settle();
    expect(get(id)).toMatchObject({ status: 'needs-sign-in', error: 'signed out', signedIn: false });
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'keys.json'), '{}');
    await core.services.messengers.remove(id);
    expect(existsSync(dir)).toBe(false);
  });
});
