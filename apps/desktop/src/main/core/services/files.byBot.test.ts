/**
 * A bot's Files tab lists that bot's files only: `files.list` with a `botId` keeps the files of its chats, and each new
 * file is announced with the bot whose chat it is in (a file of no chat names none).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let root: string;
let ada: Bot;
let bo: Bot;
let adaChat: Thread;
let boChat: Thread;
const announced: { name: string; botId?: string }[] = [];

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-files-by-bot-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
  });
  await core.start();
  core.ctx.bus.on((e) => { if (e.event === 'file.created') announced.push(e.payload as { name: string; botId?: string }); });
  ada = core.services.bots.create({ name: 'Ada', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  bo = core.services.bots.create({ name: 'Bo', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  adaChat = core.services.threads.chatFor(ada.id);
  boChat = core.services.threads.chatFor(bo.id);
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('files by bot', () => {
  it('lists only the files of the bot asked for', () => {
    core.services.files.storePage('Ada one', '<p>a</p>', adaChat.id);
    core.services.files.storePage('Ada two', '<p>a</p>', adaChat.id);
    core.services.files.storePage('Bo one', '<p>b</p>', boChat.id);
    expect(core.services.files.list({ botId: ada.id }).map((f) => f.caption).sort()).toEqual(['Ada one', 'Ada two']);
    expect(core.services.files.list({ botId: bo.id }).map((f) => f.caption)).toEqual(['Bo one']);
    expect(core.services.files.list().length).toBe(3);
  });

  it('announces each new file with its bot', () => {
    expect(announced.map((a) => [a.name, a.botId])).toEqual([
      ['ada-one.html', ada.id],
      ['ada-two.html', ada.id],
      ['bo-one.html', bo.id],
    ]);
  });
});
