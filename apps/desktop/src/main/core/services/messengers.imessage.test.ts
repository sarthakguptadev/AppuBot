/**
 * A bot's iMessage line end to end against a stand-in Photon (`testing/photonFake.ts`): the one-click sign-in (public
 * client, PKCE), the bot's project, the line assigned to the user's own number (through a plan still being set up),
 * the event stream, a message in and the bot's reply out with read receipt and typing, files and voice both ways,
 * rotating refresh tokens kept on disk, a dropped stream resuming from its cursor, and disconnecting.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IMESSAGE_SIGNED_IN_LINK, type Bot, type Messenger } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { FAKE_PROJECT, PhotonFake } from '../testing/photonFake';
import { silentLogger } from '../util';
import type { MessengerTransport } from './messengers';
import { isImessageReturn, validHandle } from './imessageSetup';
import { normalHandle, readableNumber } from './imessageClient';

let core: Core;
let root: string;
let bot: Bot;
let runtime: FakeRuntime;
const photon = new PhotonFake();
const opened: string[] = [];

const until = async (ok: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 15));
  }
};
const stored = (id: string) => (JSON.parse(readFileSync(join(root, 'data', 'messengers.json'), 'utf8')) as { id: string; tokens?: Record<string, string> }[]).find((m) => m.id === id);
const flush = () => new Promise((r) => setTimeout(r, 250));
const view = (id: string): Messenger => core.services.messengers.list().find((m) => m.id === id)!;
const transport = (id: string) => (core.services.messengers as unknown as { live: Map<string, { tr: MessengerTransport }> }).live.get(id)?.tr;

beforeAll(async () => {
  await photon.listen();
  root = mkdtempSync(join(tmpdir(), 'appubot-imessage-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: (url) => { opened.push(url); }, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    photon: { oauth: photon.origin, api: photon.origin },
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
  runtime.reply = (text) => (text.includes('2+2') ? 'The answer is **4**.' : text.includes('photo') ? 'Nice photo.' : undefined);
  core.services.messengers.imessage.provisionWaits = [10, 10, 10];
});

afterAll(async () => {
  await core.stop();
  await photon.close();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('handles and return addresses', () => {
  it('takes a number with its country code or an Apple ID email', () => {
    expect(validHandle('+1 (415) 555-0123')).toBe('+14155550123');
    expect(validHandle('  Asha@iCloud.com ')).toBe('asha@icloud.com');
    expect(validHandle('415 555')).toBeNull();
    expect(validHandle('hello')).toBeNull();
    expect(normalHandle('+91 98765 43210')).toBe('+919876543210');
    expect(readableNumber('+14155550188')).toBe('+1 415 555 0188');
  });

  it('accepts only its own return addresses from a device', () => {
    expect(isImessageReturn(IMESSAGE_SIGNED_IN_LINK)).toBe(true);
    expect(isImessageReturn('appubot-dev://imessage/signed-in')).toBe(true);
    expect(isImessageReturn('https://appu.bot/app/imessage/signed-in')).toBe(true);
    expect(isImessageReturn('http://localhost:5199/app/imessage/signed-in')).toBe(true);
    for (const bad of ['http://evil.example/imessage/signed-in', 'https://appu.bot/app/apps/signed-in', 'appubot://apps/signed-in', 'https://appu.bot/app/imessage/signed-in?x=1', 'javascript:alert(1)']) expect(isImessageReturn(bad), bad).toBe(false);
  });
});

describe('connecting with one click', () => {
  let id = '';

  it('opens Photon in this computer’s browser, coming back to the gateway', async () => {
    id = core.services.messengers.add({ kind: 'imessage', botId: bot.id }).id;
    expect(view(id)).toMatchObject({ kind: 'imessage', status: 'needs-sign-in', signedIn: false });
    expect(await core.services.messengers.signIn({ id })).toEqual({});
    const url = new URL(opened.at(-1)!);
    expect(url.origin + url.pathname).toBe(`${photon.origin}/oauth2/auth`);
    expect(url.searchParams.get('redirect_uri')).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/imessage\/signed-in$/);
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('scope')).toContain('organization:create_project');
    expect(photon.clients).toHaveLength(1);
  });

  it('a device signing in for a cloud computer names its own return address and gets the page', async () => {
    const { url } = await core.services.messengers.signIn({ id, redirectUri: IMESSAGE_SIGNED_IN_LINK });
    expect(new URL(url!).searchParams.get('redirect_uri')).toBe(IMESSAGE_SIGNED_IN_LINK);
    expect(photon.clients.map((c) => c.redirect)).toEqual([expect.stringContaining('127.0.0.1'), IMESSAGE_SIGNED_IN_LINK]);
    await expect(core.services.messengers.signIn({ id, redirectUri: 'https://evil.example/cb' })).rejects.toThrow();
    // a second start for the same address reuses its client
    await core.services.messengers.signIn({ id, redirectUri: IMESSAGE_SIGNED_IN_LINK });
    expect(photon.clients).toHaveLength(2);
  });

  it('comes back, makes the bot’s project, and asks for the user’s own number', async () => {
    const { url } = await core.services.messengers.signIn({ id, redirectUri: IMESSAGE_SIGNED_IN_LINK });
    const back = photon.approve(url!);
    expect(await core.services.messengers.finishSignIn({ code: 'wrong', state: 'nope' })).toEqual({ ok: false });
    const r = await core.services.messengers.finishSignIn(back);
    expect(r).toMatchObject({ ok: true, messenger: { awaiting: 'handle', signedIn: false } });
    expect(photon.projects).toEqual([{ projectId: FAKE_PROJECT, name: `AppuBot · ${bot.name}`, organizationId: 'pho_org_fake1' }]);
    // the code is one-time
    expect((await core.services.messengers.finishSignIn(back)).ok).toBe(false);
    expect(JSON.stringify(core.services.messengers.list())).not.toMatch(/rt_cli|at_/);
  });

  it('assigns the line to that number (waiting out the plan being set up) and connects', async () => {
    await expect(core.services.messengers.configure({ id, handle: 'not a number' })).rejects.toThrow(/country code/);
    photon.billingPending = 2;
    const m = await core.services.messengers.configure({ id, handle: '+1 (415) 555-0123' });
    expect(photon.assignments).toMatchObject([{ handle: '+14155550123', assignedPhoneNumber: '+14155550188' }]);
    expect(m).toMatchObject({ signedIn: true, enabled: true, handle: '+1 415 555 0188', link: 'sms:+14155550188' });
    expect(m.awaiting).toBeUndefined();
    await until(() => view(id).status === 'connected');
    expect(photon.subscribes[0]).toEqual({ startSeq: 0, apiVersion: '2026-07-01' });
  });

  it('answers a text in the same conversation, with a read receipt and typing', async () => {
    photon.text('+14155550123', 'What is 2+2?');
    await until(() => photon.sent.some((s) => s.body.content.type === 'text'));
    await until(() => photon.sent.some((s) => s.body.content.type === 'typing' && s.body.content.active === false));
    const reply = photon.sent.find((s) => s.body.content.type === 'text')!;
    expect(reply.body).toEqual({ spaceId: 'pho_spc_1', senderId: 'pho_usr_agent', content: { type: 'text', format: 'plain', text: 'The answer is 4.' } });
    expect(photon.sent.find((s) => s.body.content.type === 'typing')!.body.content).toEqual({ type: 'typing', active: true });
    expect(photon.reads).toEqual([{ spaceId: 'pho_spc_1', actorId: 'pho_usr_agent' }]);
    const chat = core.services.threads.chatFor(bot.id);
    expect(JSON.stringify(core.services.threads.messages(chat.id, {}))).toContain('What is 2+2?');
    await flush();
    expect(Number(stored(id)!.tokens!.cursor)).toBeGreaterThan(0);
  });

  it('takes a photo and a voice note as files for the bot', async () => {
    const photo = photon.file('image/jpeg', 'IMG_0001.jpeg', Buffer.from('jpegbytes'));
    const voice = photon.file('audio/x-m4a', 'Audio Message.m4a', Buffer.from('m4abytes'));
    photon.deliver(photon.message('+14155550123', 'pho_spc_1', { type: 'group', parts: [{ type: 'text', format: 'plain', text: 'a photo' }, { type: 'attachment', attachmentId: photo }] }));
    await until(() => photon.sent.filter((s) => s.body.content.type === 'text').length === 2);
    photon.deliver(photon.message('+14155550123', 'pho_spc_1', { type: 'voice', attachmentId: voice }));
    const names = () => core.services.files.list();
    await until(() => JSON.stringify(names()).includes('Audio Message.m4a'));
    expect(JSON.stringify(names())).toContain('IMG_0001.jpeg');
  });

  it('sends a file as an attachment and audio as a voice note', async () => {
    const tr = transport(id)!;
    const png = join(root, 'chart.png');
    const ogg = join(root, 'reply.m4a');
    writeFileSync(png, Buffer.from('pngbytes'));
    writeFileSync(ogg, Buffer.from('audiobytes'));
    await tr.sendFile({ conv: 'pho_spc_1' }, { path: png, name: 'chart.png', mime: 'image/png', size: 8, caption: 'Your *chart*' });
    await tr.sendFile({ conv: 'pho_spc_1' }, { path: ogg, name: 'reply.m4a', mime: 'audio/mp4', size: 10 });
    // the bot's contact card went after its first reply (messengers.imessage.card.test.ts)
    const files = photon.uploads.filter((u) => u.contentType !== 'text/vcard');
    expect(files.map((u) => [u.filename, u.contentType, u.data.toString()])).toEqual([['chart.png', 'image/png', 'pngbytes'], ['reply.m4a', 'audio/mp4', 'audiobytes']]);
    const last = photon.sent.slice(-3).map((s) => s.body.content);
    expect(last).toEqual([{ type: 'attachment', attachmentId: files[0]!.id }, { type: 'text', format: 'plain', text: 'Your chart' }, { type: 'voice', attachmentId: files[1]!.id }]);
  });

  it('asks a question with numbered choices and takes the number as the answer', async () => {
    const tr = transport(id)!;
    const asked = photon.sent.length;
    await tr.sendButtons({ conv: 'pho_spc_1' }, 'Which one?', [{ label: 'Red', data: 'q:0' }, { label: 'Blue', data: 'q:1' }]);
    expect(photon.sent[asked]!.body.content.text).toBe('Which one?\n\n1. Red\n2. Blue');
  });

  it('keeps each new refresh token before using it, and resumes a dropped stream from its cursor', async () => {
    photon.expiresIn = 1;
    await flush();
    const cursor = Number(stored(id)!.tokens!.cursor);
    photon.dropSockets();
    await until(() => photon.subscribes.length >= 2);
    expect(photon.subscribes.at(-1)!.startSeq).toBe(cursor);
    photon.text('+14155550123', 'and 2+2 again?');
    await until(() => photon.sent.filter((s) => s.body.content.text === 'The answer is 4.').length === 2);
    await flush();
    expect(stored(id)!.tokens!.refresh).toBe(photon.issued.at(-1));
    expect(photon.refreshes.has(stored(id)!.tokens!.refresh!)).toBe(true);
    photon.expiresIn = 300;
  });

  it('says plainly when the plan has no lines left', async () => {
    const other = core.services.bots.create({ name: 'Ledger' } as never) as Bot | undefined;
    if (!other) return;
    const m2 = core.services.messengers.add({ kind: 'imessage', botId: other.id });
    const { url } = await core.services.messengers.signIn({ id: m2.id, redirectUri: IMESSAGE_SIGNED_IN_LINK });
    await core.services.messengers.finishSignIn(photon.approve(url!));
    for (let i = 0; i < 24; i++) photon.assignments.push({ id: `x${i}`, handle: `+1415555${String(1000 + i)}`, assignedPhoneNumber: '+14155550199' });
    await expect(core.services.messengers.configure({ id: m2.id, handle: 'asha@icloud.com' })).rejects.toThrow(/no iMessage lines left/);
    photon.assignments = photon.assignments.filter((a) => !a.id.startsWith('x'));
    await core.services.messengers.remove(m2.id);
  });

  it('disconnecting gives the line back and ends the sign-in', async () => {
    const refresh = stored(id)!.tokens!.refresh!;
    await core.services.messengers.remove(id);
    expect(photon.assignments.find((a) => a.handle === '+14155550123')!.releasedAt).toBeTruthy();
    expect(photon.revoked).toContain(refresh);
    expect(core.services.messengers.list().some((m) => m.id === id)).toBe(false);
  });
});

describe('a copy of the bot on another computer', () => {
  it('gets a project and line of its own, never the first computer’s found by its name', async () => {
    const root2 = mkdtempSync(join(tmpdir(), 'appubot-imessage-2-'));
    const opened2: string[] = [];
    const other = createCore({
      paths: { dataDir: join(root2, 'data'), botsRoot: join(root2, 'bots'), filesDir: join(root2, 'data', 'files'), logsDir: join(root2, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => new FakeRuntime(hooks),
      openExternal: (url) => { opened2.push(url); }, openTerminal: () => undefined, nativeNotify: () => undefined,
      version: '0.0.0-test', hostName: 'AppuBot Cloud', log: silentLogger, port: 0, quiet: true,
      computerBackends: () => [], helperTransport: () => null,
      photon: { oauth: photon.origin, api: photon.origin },
    });
    await other.start();
    try {
      // the same bot, copied: the same name
      const copy = other.services.bots.list()[0]!;
      other.services.bots.update(copy.id, { name: bot.name });
      const before = photon.projects.length;
      expect(photon.projects.some((p) => p.name === `AppuBot · ${bot.name}`)).toBe(true);
      const id2 = other.services.messengers.add({ kind: 'imessage', botId: copy.id }).id;
      await other.services.messengers.signIn({ id: id2 });
      const r = await other.services.messengers.finishSignIn(photon.approve(opened2.at(-1)!));
      expect(r).toMatchObject({ ok: true, messenger: { awaiting: 'handle', signedIn: false } });
      expect(photon.projects).toHaveLength(before + 1);
      expect(photon.projects.at(-1)).toMatchObject({ name: `AppuBot · ${bot.name}` });
      expect(photon.projects.at(-1)!.projectId).not.toBe(FAKE_PROJECT);
    } finally {
      await other.stop();
      rmSync(root2, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
