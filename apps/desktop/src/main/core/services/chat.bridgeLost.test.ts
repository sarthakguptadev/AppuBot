/**
 * A chat's agent whose AppuBot tools bridge went away while the agent itself kept running (the bridge crashed, or the
 * agent dropped it) starts again before its next turn, resuming the conversation, so it has its tools back. A bridge
 * that reconnects, or one that never connected (an agent that starts its tools later), restarts nothing.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient, type ConnectionState } from '@appubot/client';
import type { McpServerStdio } from '@appubot/agent-runtime';
import type { Bot, Thread } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;
let thread: Thread;
const bridges: GatewayClient[] = [];
const WS = WebSocket as unknown as typeof globalThis.WebSocket;

async function turn(text: string): Promise<void> {
  const before = runtime.prompts.length;
  core.services.chat.send({ botId: bot.id, text, attachments: [], images: [] });
  await vi.waitFor(() => expect(runtime.prompts.length).toBe(before + 1));
  await vi.waitFor(() => expect(core.services.threads.require(thread.id).status).toBe('idle'));
}

const sessionId = () => core.services.threads.require(thread.id).acpSessionId!;
const bridgeToken = () => (runtime.created.at(-1)!.mcpServers![0]! as McpServerStdio).env.APPUBOT_TOKEN!;

function until(c: GatewayClient, want: ConnectionState): Promise<void> {
  return new Promise((resolve) => {
    const off = c.onState((s) => { if (s === want) { off(); resolve(); } });
  });
}

/** the agent's bridge connecting to the gateway with the session's token */
async function linkBridge(): Promise<GatewayClient> {
  const c = new GatewayClient({ baseUrl: `http://127.0.0.1:${core.gateway.port}`, token: bridgeToken(), device: { id: 'bridge', name: 'bridge', platform: 'cli' }, WebSocketImpl: WS, callTimeoutMs: 5000 });
  bridges.push(c);
  const up = until(c, 'connected');
  c.connect();
  await up;
  return c;
}

async function dropBridge(c: GatewayClient): Promise<void> {
  const down = until(c, 'closed');
  c.close();
  await down;
  await new Promise((r) => setTimeout(r, 100));
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-bridge-lost-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
  });
  await core.start();
  runtime.reply = () => 'ok';
  bot = core.services.bots.create({ name: 'Bridged', providerId: 'claude-code' } as Parameters<typeof core.services.bots.create>[0]);
  thread = core.services.threads.chatFor(bot.id);
});

afterEach(() => { for (const c of bridges.splice(0)) c.close(); });

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('an agent that lost its tools bridge', () => {
  it('keeps its agent while the bridge never connected', async () => {
    await turn('hello');
    const started = runtime.created.length;
    await turn('hello again');
    expect(runtime.created.length).toBe(started);
  });

  it('keeps its agent while the bridge is connected, and after it reconnects', async () => {
    const started = runtime.created.length;
    const first = await linkBridge();
    await turn('with tools');
    expect(runtime.created.length).toBe(started);
    await dropBridge(first);
    await linkBridge();
    await turn('tools back');
    expect(runtime.created.length).toBe(started);
  });

  it('starts its agent again, resuming the conversation, before the turn after the bridge went away', async () => {
    const started = runtime.created.length;
    const before = sessionId();
    const bridge = await linkBridge();
    await dropBridge(bridge);
    await turn('are your tools there?');
    expect(runtime.created.length).toBe(started + 1);
    expect(runtime.created.at(-1)!.resumeSessionId).toBe(before);
    expect(runtime.prompts.at(-1)!.sessionId).toBe(sessionId());
  });

  it('restarts once: the new session’s bridge is a new link', async () => {
    const started = runtime.created.length;
    await turn('once more');
    expect(runtime.created.length).toBe(started);
  });
});
