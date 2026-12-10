/**
 * A chat's reasoning efforts before its agent has said which (2026-11-30): a new chat, or one moved to another model
 * while its agent wasn't running, shows the levels known for its own model, never another model's empty list (Haiku
 * 4.5 has no choice of effort, so a chat started after one on it showed the picker's effort bar empty).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let root: string;

const LEVELS = [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }];
const MODELS = [{ id: 'sonnet', name: 'Sonnet' }, { id: 'claude-haiku-4-5', name: 'Haiku 4.5' }];

const newBot = (name: string, modelId?: string): Bot =>
  core.services.bots.create({ name, providerId: 'claude-code', ...(modelId ? { modelId } : {}) } as Parameters<typeof core.services.bots.create>[0]);

/** a chat whose agent ran on `modelId` and reported `efforts` for it, a second after the last one */
function ran(name: string, modelId: string, efforts: Thread['efforts']): Thread {
  vi.setSystemTime(Date.now() + 1000);
  const t = core.services.threads.create({ botId: newBot(name).id });
  return core.services.threads.update(t.id, { acpSessionId: `sess-${t.id}`, models: MODELS, modelId, efforts });
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-efforts-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
  });
  await core.start();
  vi.useFakeTimers({ toFake: ['Date'] });
});

afterAll(async () => {
  vi.useRealTimers();
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('a chat’s efforts before its agent says', () => {
  it('a new chat keeps its levels when the last chat used was on a model without any', () => {
    ran('On Sonnet', 'sonnet', LEVELS);
    ran('On Haiku 4.5', 'claude-haiku-4-5', []);
    const fresh = core.services.threads.create({ botId: newBot('New').id });
    expect(fresh.efforts).toEqual(LEVELS);
  });

  it('a new chat on a model takes that model’s levels, none for one without a choice', () => {
    ran('Haiku 4.5 again', 'claude-haiku-4-5', []);
    ran('Sonnet again', 'sonnet', LEVELS);
    expect(core.services.threads.create({ botId: newBot('On Haiku', 'claude-haiku-4-5').id }).efforts).toEqual([]);
    expect(core.services.threads.create({ botId: newBot('On Sonnet', 'sonnet').id }).efforts).toEqual(LEVELS);
  });

  it('a model picked while the agent isn’t running brings that model’s levels', async () => {
    const t = ran('Switcher', 'claude-haiku-4-5', []);
    expect((await core.services.chat.setModel(t.id, 'sonnet')).efforts).toEqual(LEVELS);
    expect((await core.services.chat.setModel(t.id, 'claude-haiku-4-5')).efforts).toEqual([]);
  });
});
