/** An answer the app itself cut off (a quit, a restart into an update) is no failure to tell about: the chat keeps its last words. */
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let thread: Thread;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-cutoff-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, quiet: true,
  });
  await core.start();
  const bot = core.services.bots.create({ name: 'Ledger', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  thread = core.services.threads.chatFor(bot.id);
});
afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

const turn = async (reply: () => string): Promise<string> => {
  runtime.reply = reply;
  const { agentMessageId } = core.services.chat.send({ threadId: thread.id, text: 'and the rent?', attachments: [], images: [] });
  const ended = () => core.services.threads.messages(thread.id, { limit: 50 }).find((m) => m.id === agentMessageId)!.status;
  await vi.waitFor(() => expect(['complete', 'error']).toContain(ended()));
  await vi.waitFor(() => expect(['idle', 'error']).toContain(core.services.threads.require(thread.id).status));
  return core.services.threads.require(thread.id).lastMessagePreview;
};

it('keeps the chat’s last words and notifies nobody, where a real failure does both', async () => {
  const notify = vi.spyOn(core.services.notifications, 'notify');
  expect(await turn(() => 'The rent is paid.')).toBe('The rent is paid.');
  notify.mockClear();
  expect(await turn(() => { throw new Error('Session closed'); })).toBe('and the rent?');
  expect(notify).not.toHaveBeenCalled();
  expect(await turn(() => { throw new Error('The model is down'); })).toMatch(/^Error: /);
  expect(notify).toHaveBeenCalledTimes(1);
});
