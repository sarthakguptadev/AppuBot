/**
 * A bot's computer steps reach the screen only while computer use is on for it: the bridge leaves its computer tools
 * out otherwise, and the gateway refuses the calls all the same, since the agent's token can make them directly.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentContext } from './auth';
import type { Bot } from '@appubot/protocol';
import { createCore, type Core } from './app';
import { buildHandlers, type CallCtx, type Handlers } from './handlers';
import { FakeRuntime } from './testing/fakeRuntime';
import { silentLogger } from './util';

let core: Core;
let root: string;
let bot: Bot;
let h: Handlers;
const reached: string[] = [];

const agentCx = (a: AgentContext): CallCtx => ({ role: 'agent', deviceId: 'agent', agent: a });
const own = (): AgentContext => ({ botId: bot.id, threadId: core.services.threads.chatFor(bot.id).id });
const action = { type: 'click', x: 10, y: 10 } as never;

/** each computer call an agent can make, through the gateway's handlers */
function calls(cx: CallCtx): (() => Promise<unknown>)[] {
  return [
    async () => h['computer.act']({ action } as never, cx),
    async () => h['computer.batch']({ steps: [action], look: 'window' } as never, cx),
    async () => h['computer.screenshot']({} as never, cx),
  ];
}

async function reaches(cx: CallCtx): Promise<void> {
  for (const c of calls(cx)) await c();
  expect(reached).toEqual(['act', 'batch', 'screenshot']);
}

async function refused(cx: CallCtx): Promise<void> {
  for (const c of calls(cx)) await expect(c()).rejects.toThrow(/can't use the computer/);
  expect(reached).toEqual([]);
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-computer-gate-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
  h = buildHandlers(core.ctx);
  const computer = core.services.computer as unknown as Record<string, unknown>;
  computer.act = async () => { reached.push('act'); return { ok: true }; };
  computer.batch = async () => { reached.push('batch'); return { ok: true, done: 1 }; };
  computer.screenshot = async () => { reached.push('screenshot'); return { data: '', mimeType: 'image/png', width: 1, height: 1 }; };
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

beforeEach(() => {
  reached.length = 0;
  core.services.bots.update(bot.id, { computerUse: true });
  core.services.settings.update({ computer: { ...core.services.settings.get().computer, enabled: true } });
});

describe('an agent\'s computer calls', () => {
  it('reach the computer while computer use is on for its bot', async () => {
    await reaches(agentCx(own()));
  });

  it('are refused while the bot\'s computer use is off', async () => {
    core.services.bots.update(bot.id, { computerUse: false });
    await refused(agentCx(own()));
  });

  it('are refused while computer use is off for the computer', async () => {
    core.services.settings.update({ computer: { ...core.services.settings.get().computer, enabled: false } });
    await refused(agentCx(own()));
  });

  it('are refused in a side thread started without the computer', async () => {
    const parent = core.services.threads.chatFor(bot.id);
    const side = core.services.threads.create({
      botId: bot.id,
      task: { parentId: parent.id, rootId: parent.id, depth: 1, state: 'running', brief: 'Look something up', by: 'bot', tools: { computer: false }, maxTurns: 10, turns: 0, live: 0, total: 0, startedAt: Date.now() },
    });
    await refused(agentCx({ botId: bot.id, threadId: side.id }));
  });

  it('leave the app\'s own calls alone', async () => {
    core.services.bots.update(bot.id, { computerUse: false });
    await reaches({ role: 'owner', deviceId: 'mac' });
  });
});
