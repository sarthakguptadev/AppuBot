/**
 * Side threads reach every agent a bot runs on: each session's AppuBot bridge offers their tools (`APPUBOT_THREADS=1`)
 * and the agent's own subagents are off, whatever the agent; a group room's chat gets neither. The guide in a bot's
 * instructions names only tools its bridge offers.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BUILTIN_PROVIDERS, type CreateSessionOptions, type McpServerStdio } from '@appubot/agent-runtime';
import { createCore, type Core } from '../app';
import { buildHandlers } from '../handlers';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const dirs: string[] = [];
const cores: Core[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop();
  for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const until = async (ok: () => boolean, ms = 15_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

async function boot(): Promise<{ core: Core; runtime: FakeRuntime }> {
  const root = mkdtempSync(join(tmpdir(), 'appubot-thread-tools-'));
  dirs.push(root);
  let runtime!: FakeRuntime;
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  cores.push(core);
  await core.start();
  runtime.setProviders(BUILTIN_PROVIDERS.map((p) => ({ id: p.id, name: p.name, command: `fake-${p.id}`, args: [], env: {}, builtin: true, enabled: true })));
  await core.services.providers.refresh();
  return { core, runtime };
}

const sessionOf = (runtime: FakeRuntime, threadId: string): CreateSessionOptions | undefined => [...runtime.created].reverse().find((c) => c.env?.APPUBOT_THREAD_ID === threadId);
const bridgeEnv = (o: CreateSessionOptions | undefined) => ((o?.mcpServers?.find((s) => s.name === 'appubot') as McpServerStdio | undefined)?.env ?? {}) as Record<string, string>;

/** tools the bridge offers every bot's chat with side threads on: theirs, its own (memory, messages) and the bot tools */
async function bridgeToolNames(): Promise<Set<string>> {
  // the bridge's own sources (a package of its own, outside this project's files)
  const src = (f: string) => new URL(`../../../../../../packages/mcp-bridge/src/${f}`, import.meta.url).href;
  const { addThreadTools } = (await import(src('threadTools.ts'))) as { addThreadTools: (server: McpServer, call: () => Promise<unknown>, o: { side: boolean }) => string[] };
  const { userTools, botTools } = (await import(src('tools.ts'))) as { userTools: Record<string, unknown>; botTools: Record<string, unknown> };
  const server = new McpServer({ name: 'appubot', version: '0' });
  return new Set([...addThreadTools(server, async () => ({}), { side: true }), ...Object.keys(userTools), ...Object.keys(botTools)]);
}

describe('side threads on every agent', () => {
  it('gives each agent\'s session the side-thread tools and turns its own subagents off', async () => {
    const { core, runtime } = await boot();
    const s = core.services;
    const ids = BUILTIN_PROVIDERS.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['claude-code', 'codex', 'cursor', 'grok', 'copilot', 'opencode']));
    for (const id of ids) {
      const bot = s.bots.create({ name: `Bot ${id}`, providerId: id });
      const sent = s.chat.send({ botId: bot.id, text: 'hello', attachments: [], images: [] }, 'desktop');
      await until(() => !!sessionOf(runtime, sent.userMessage.threadId));
      const session = sessionOf(runtime, sent.userMessage.threadId)!;
      expect({ id, provider: session.providerId, threads: bridgeEnv(session).APPUBOT_THREADS, noSubagents: session.noSubagents }).toEqual({ id, provider: id, threads: '1', noSubagents: true });
    }
  });

  it('offers a group room\'s chat neither', async () => {
    const { core, runtime } = await boot();
    const s = core.services;
    const bot = s.bots.list()[0]!;
    const room = s.threads.create({ botId: bot.id, source: 'group' });
    void s.chat.send({ botId: bot.id, threadId: room.id, text: 'hello', attachments: [], images: [] }, 'desktop');
    await until(() => !!sessionOf(runtime, room.id));
    expect(bridgeEnv(sessionOf(runtime, room.id)).APPUBOT_THREADS).toBeUndefined();
    expect(sessionOf(runtime, room.id)!.noSubagents).toBeUndefined();
  });

  it('leaves the browser out of a side thread started without it', async () => {
    const { core, runtime } = await boot();
    const s = core.services;
    const bot = s.bots.list()[0]!;
    const parent = s.threads.chatFor(bot.id);
    const side = s.threads.create({
      botId: bot.id,
      task: { parentId: parent.id, rootId: parent.id, depth: 1, state: 'running', brief: 'Sum it up', by: 'bot', tools: { browser: false }, maxTurns: 10, turns: 0, live: 0, total: 0, startedAt: Date.now() },
    });
    void s.chat.send({ botId: bot.id, threadId: side.id, text: 'go', attachments: [], images: [] }, 'desktop');
    await until(() => !!sessionOf(runtime, side.id));
    expect(bridgeEnv(sessionOf(runtime, side.id)).APPUBOT_BROWSER).toBe('0');
    await expect(Promise.resolve().then(() => buildHandlers(core.ctx)['browser.act']({ action: { type: 'snapshot' } } as never, { role: 'agent', deviceId: 'agent', agent: { botId: bot.id, threadId: side.id } })))
      .rejects.toThrow(/without the browser/);
    void s.chat.send({ botId: bot.id, threadId: parent.id, text: 'hi', attachments: [], images: [] }, 'desktop');
    await until(() => !!sessionOf(runtime, parent.id));
    expect(bridgeEnv(sessionOf(runtime, parent.id)).APPUBOT_BROWSER).toBeUndefined();
  });

  it('names only tools the bridge offers in the guide', async () => {
    const { core } = await boot();
    const bot = core.services.bots.list()[0]!;
    const md = readFileSync(join(bot.workspace, 'CLAUDE.md'), 'utf8');
    const guide = md.slice(md.indexOf('## Side threads'));
    expect(guide).toContain('start_thread');
    const named = new Set(guide.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? []);
    const offered = await bridgeToolNames();
    expect(offered.has('start_thread')).toBe(true);
    expect([...named].filter((n) => !offered.has(n))).toEqual([]);
  });
});
