/**
 * Side threads as an agent drives them: through the gateway, with the agent token its session was started with (the
 * bridge's `APPUBOT_TOKEN`). A chat starts two side threads and waits; each reports with its own token; the chat is
 * woken once with both and its reply notifies. With side threads off the bridge offers no tools and the methods answer
 * `unavailable`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { GatewayClient } from '@appubot/client';
import type { CreateSessionOptions, McpServerStdio } from '@appubot/agent-runtime';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';

const WS = WebSocket as unknown as typeof globalThis.WebSocket;
const until = async (ok: () => boolean, ms = 20_000) => { const t0 = Date.now(); while (!ok()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

const dirs: string[] = [];
const cores: Core[] = [];
afterAll(async () => {
  for (const c of cores) await c.stop();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

async function boot(sideThreads: boolean): Promise<{ core: Core; runtime: FakeRuntime }> {
  const root = mkdtempSync(join(tmpdir(), 'appubot-tasks-agent-'));
  dirs.push(root);
  let runtime!: FakeRuntime;
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName: 'test-mac', log: silentLogger, validate: true, port: 0, host: '127.0.0.1', quiet: true,
    computerBackends: () => [], helperTransport: () => null, sideThreads, taskResumeMs: 200,
  });
  cores.push(core);
  await core.start();
  await core.services.providers.refresh();
  runtime.crashOn = null;
  return { core, runtime };
}

/** the bridge each session was started with: its env, by thread */
const bridgeOf = (runtime: FakeRuntime, threadId: string): Record<string, string> => {
  const o = [...runtime.created].reverse().find((c: CreateSessionOptions) => c.env?.APPUBOT_THREAD_ID === threadId);
  return ((o?.mcpServers?.find((s) => s.name === 'appubot') as McpServerStdio | undefined)?.env ?? {}) as Record<string, string>;
};

/** an agent's own connection, as its bridge makes it */
async function agent(core: Core, token: string): Promise<GatewayClient> {
  const c = new GatewayClient({ baseUrl: `http://127.0.0.1:${core.gateway.port}`, token, device: { id: `agent-${token.slice(0, 6)}`, name: 'AppuBot agent bridge', platform: 'cli' }, WebSocketImpl: WS, callTimeoutMs: 30_000 });
  await new Promise<void>((resolve, reject) => {
    const off = c.onState((s, err) => { if (s === 'connected') { off(); resolve(); } if (s === 'unauthorized') { off(); reject(new Error(err)); } });
    c.connect();
  });
  return c;
}

describe('side threads through the agent tools', () => {
  it('a chat starts two side threads and waits; both report; one wake with both; its reply notifies', async () => {
    const { core, runtime } = await boot(true);
    const bot = core.services.bots.list()[0]!;
    expect(readFileSync(join(bot.workspace, 'CLAUDE.md'), 'utf8')).toContain('## Side threads');
    const pushes: { kind: string; threadId?: string }[] = [];
    const notify = core.services.notifications.notify.bind(core.services.notifications);
    core.services.notifications.notify = (o) => { if (o.push) pushes.push({ kind: o.push.kind, threadId: o.threadId }); notify(o); };
    const clients: GatewayClient[] = [];
    const wakes: string[] = [];
    const started: string[] = [];
    runtime.reply = async (text, sid) => {
      const th = core.services.threads.list({ limit: 10_000 }).find((t) => t.acpSessionId === sid);
      if (!th) return 'ok';
      const env = bridgeOf(runtime, th.id);
      const me = await agent(core, env.APPUBOT_TOKEN!);
      clients.push(me);
      if (th.task) {
        expect(env.APPUBOT_SIDE_THREAD).toBe('1');
        await me.call('agent.threads.report', { status: 'done', summary: `did ${th.title}` });
        return 'Reported.';
      }
      if (text.includes('(Side thread report')) { wakes.push(text); return 'Both are in: here is the month.'; }
      expect(env.APPUBOT_THREADS).toBe('1');
      expect(env.APPUBOT_SIDE_THREAD).toBeUndefined();
      for (const title of ['List vendors', 'Sum invoices']) started.push((await me.call('agent.threads.start', { title, brief: `Do: ${title}` })).threadId);
      const { waiting } = await me.call('agent.threads.wait', { until: 'all' });
      expect(waiting).toBe(2);
      return 'Started two side threads.';
    };
    const chat = core.services.threads.create({ botId: bot.id });
    core.services.chat.send({ threadId: chat.id, text: 'Close the month', attachments: [], images: [] }, 'desktop');
    await until(() => pushes.some((p) => p.threadId === chat.id && p.kind === 'done'));
    expect(started).toHaveLength(2);
    expect(wakes).toHaveLength(1);
    expect(wakes[0]).toContain('did List vendors');
    expect(wakes[0]).toContain('did Sum invoices');
    for (const id of started) expect(core.services.threads.get(id)?.task?.state).toBe('done');
    expect(pushes.filter((p) => started.includes(p.threadId ?? ''))).toEqual([]);
    // a side thread's own tools are not the chat's: it can't start under a sibling or report as the chat
    const sibling = await agent(core, bridgeOf(runtime, started[0]!).APPUBOT_TOKEN!);
    clients.push(sibling);
    await expect(sibling.call('agent.threads.read', { threadId: started[1]!, last: 5 })).rejects.toMatchObject({ code: 'not_in_tree' });
    for (const c of clients) c.close();
  }, 40_000);

  it('off: the bridge offers no side-thread tools, the instructions leave them out, and the methods answer unavailable', async () => {
    const { core, runtime } = await boot(false);
    const bot = core.services.bots.list()[0]!;
    expect(readFileSync(join(bot.workspace, 'CLAUDE.md'), 'utf8')).not.toContain('Side threads');
    let tried: unknown;
    runtime.reply = async (_text, sid) => {
      const th = core.services.threads.list({ limit: 10_000 }).find((t) => t.acpSessionId === sid);
      if (!th) return 'ok';
      const env = bridgeOf(runtime, th.id);
      expect(env.APPUBOT_THREADS).toBeUndefined();
      const me = await agent(core, env.APPUBOT_TOKEN!);
      tried = await me.call('agent.threads.start', { title: 'x', brief: 'y' }).catch((e: unknown) => e);
      me.close();
      return 'ok';
    };
    const chat = core.services.threads.create({ botId: bot.id });
    core.services.chat.send({ threadId: chat.id, text: 'hi', attachments: [], images: [] }, 'desktop');
    await until(() => tried !== undefined);
    expect(tried).toMatchObject({ code: 'unavailable' });
  }, 30_000);
});
