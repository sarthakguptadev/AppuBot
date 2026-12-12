/**
 * Each model's own default effort: a bot nobody picked a level for starts its agent on the model's default (no level
 * asked for), and resetting a running chat sends the agent's own `default` level where it has one.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let runtime: FakeRuntime;
let root: string;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-effort-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
  });
  await core.start();
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe("each model's own default effort", () => {
  it('starts a new bot on the model\'s default, not on one level for every agent', async () => {
    runtime.effortsOffered = ['default', 'low', 'medium', 'high', 'xhigh', 'max'].map((id) => ({ id, name: id }));
    runtime.ownEffort = 'default';
    const bot = core.services.bots.create({ name: 'Plain', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
    expect(core.services.settings.get().defaultEffort).toBe('');
    expect(bot.effort).toBe('');
    const thread = core.services.threads.chatFor(bot.id);
    core.services.chat.warm(bot.id);
    await vi.waitFor(() => expect(core.services.threads.require(thread.id).acpSessionId).toBeTruthy());
    expect(runtime.created.at(-1)?.effortId).toBeFalsy();
    expect(core.services.threads.require(thread.id).effortId).toBe('default');

    // a level picked, then reset: the agent's own default goes back to it
    await core.services.chat.setEffort(thread.id, 'max');
    expect(runtime.effortsSet.at(-1)?.effortId).toBe('max');
    const reset = await core.services.chat.setEffort(thread.id, '');
    expect(runtime.effortsSet.at(-1)?.effortId).toBe('default');
    expect(reset.effortId).toBe('default');
  });
});
