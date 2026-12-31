/**
 * A person's own computer used by the bots on another (`desktopControl.ts` there, `macFiles.ts` asking; protocol
 * `carry.ts`): two cores and an in-process relay, over the same link that lends files. The computer being used decides:
 * each bot's level, the person's Allow for one at `ask` (asked in the chat on the other), and Stop.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { RelaySession } from '@appubot/client';
import { fromBase64Url } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import type { CoreDeps } from '../context';
import { FakeRelay } from '../testing/fakeRelay';
import { FakeRuntime } from '../testing/fakeRuntime';
import { RpcError, silentLogger } from '../util';
import { commandEnv, describe as describeOp, openableUrl, shellFor, tail } from './desktopControl';

/** a real shell starts for these: PowerShell's first start on a fresh Windows runner takes many seconds */
const SHELL_MS = 90_000;

const cores: Core[] = [];
const relays: FakeRelay[] = [];
const roots: string[] = [];
const newRoot = (name: string) => { const r = realpathSync.native(mkdtempSync(join(tmpdir(), `appubot-${name}-`))); roots.push(r); return r; };
afterEach(async () => {
  for (const c of cores.splice(0)) await c.stop();
  for (const r of relays.splice(0)) await r.close();
  // Windows holds a folder a command ran in for a moment after it ends
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

function makeCore(root: string, relay: FakeRelay, hostName: string, extra: Partial<CoreDeps> = {}): Core {
  const core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => new FakeRuntime(hooks),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: () => undefined,
    version: '0.0.0-test', hostName, log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
    connect: { relayUrl: relay.url, spreadMs: 0 },
    ...extra,
  });
  cores.push(core);
  return core;
}

async function linked(macDeps: Partial<CoreDeps> = {}, signInMs?: number) {
  const relay = new FakeRelay();
  relays.push(relay);
  await relay.listening;
  const home = newRoot('home');
  const bar = { show: vi.fn(), hide: vi.fn() };
  const notify = vi.fn();
  const mac = makeCore(newRoot('mac'), relay, 'Ada’s MacBook Pro', { homeDir: home, controlBar: bar, nativeNotify: notify, ...(signInMs ? { connect: { relayUrl: relay.url, spreadMs: 0, stream: { signInMs } } } : {}), ...macDeps });
  const cloud = makeCore(newRoot('cloud'), relay, 'Ada’s Cloud Computer');
  await mac.start();
  await cloud.start();
  const grant = await mac.services.macLink.create('Ada’s Cloud Computer');
  await until(() => relay.hosts.size === 1);
  cloud.services.macFiles.link({ linkId: grant.id, token: grant.token, connectId: grant.connectId, connectKey: grant.connectKey, name: 'Ada’s MacBook Pro' });
  const bot = cloud.services.bots.list()[0]!;
  const ctx = { threadId: 'th_test', botId: bot.id };
  return { mac, cloud, home, bar, notify, linkId: grant.id, bot, ctx };
}

const codeOf = async (p: Promise<unknown>): Promise<string> => p.then(() => 'ok', (e: unknown) => (e instanceof RpcError ? e.code : String(e)));

describe('a bot from another computer', () => {
  it('is refused until the person gives it a level, and then shows in Settings to be allowed', async () => {
    const { mac, cloud, notify, bot, ctx } = await linked();
    const refused = cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo hi' });
    await expect(refused).rejects.toThrow(/isn’t allowed to use Ada’s MacBook Pro/);
    const status = mac.services.macLink.status().control!;
    expect(status.bots).toEqual([expect.objectContaining({ botId: bot.id, name: bot.name, level: 'off' })]);
    expect(notify).toHaveBeenCalledTimes(1);
    // asked again soon after: no second notice
    await codeOf(cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo hi' }));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('runs a command here at full, with its output, and the bar shows while it works', async () => {
    const { mac, cloud, bar, linkId, bot, ctx, home } = await linked();
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'full');
    const seen: string[] = [];
    mac.ctx.bus.on((e) => { if (e.event === 'macLink.control') { const a = (e.payload as { active?: { what: string; busy: boolean } }).active; if (a) seen.push(`${a.what}:${a.busy}`); } });
    const r = await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo hello-there' });
    expect(r).toMatchObject({ mac: 'Ada’s MacBook Pro', ok: true, exitCode: 0 });
    expect(r.stdout).toContain('hello-there');
    expect(bar.show).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['echo hello-there:true', 'echo hello-there:false']);
    expect(mac.services.desktopControl.status().active).toMatchObject({ botName: bot.name, computer: 'Ada’s Cloud Computer', kind: 'run' });
    // a failing command is reported, not thrown
    const bad = await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'exit 3' });
    expect(bad).toMatchObject({ ok: false, exitCode: 3 });
    // a folder that isn't there
    await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo x', cwd: join(home, 'nope') })).rejects.toThrow(/isn’t a folder/);
  }, SHELL_MS);

  it('asks in the chat first at ask: once, for the rest of the chat, or not at all', async () => {
    const { mac, cloud, linkId, bot, ctx } = await linked();
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'ask');
    const ask = vi.spyOn(cloud.services.agentBridge, 'ask');

    ask.mockResolvedValueOnce({ answer: 'Don’t allow' });
    await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo no' })).rejects.toThrow(/didn't allow/);
    expect(ask.mock.calls[0]![1]).toContain('echo no');

    ask.mockResolvedValueOnce({ answer: 'Allow once' });
    expect((await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo once' })).stdout).toContain('once');
    ask.mockResolvedValueOnce({ answer: 'Allow for this chat' });
    await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo chat' });
    expect(ask).toHaveBeenCalledTimes(3);
    // the rest of this chat goes ahead; another chat, and the screen, are asked again
    await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo again' });
    expect(ask).toHaveBeenCalledTimes(3);
    ask.mockResolvedValueOnce({ answer: null });
    await expect(cloud.services.macFiles.agentControl({ ...ctx, threadId: 'th_other' }, { kind: 'run', command: 'echo x' })).rejects.toThrow(/didn't answer/);
    ask.mockResolvedValueOnce({ answer: 'Don’t allow' });
    await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'screenshot' })).rejects.toThrow(/didn't allow/);
    expect(ask.mock.calls.at(-1)![2]).toEqual(['Allow for this chat', 'Don’t allow']);
  }, SHELL_MS);

  it('ends a command the other computer takes back, for that call alone', async () => {
    const { mac, linkId, bot, home } = await linked();
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'full');
    const { token } = await mac.services.macLink.create('Another');
    const id = mac.services.macLink.status().links.at(-1)!.id;
    mac.services.desktopControl.setLevel(id, bot.id, bot.name, 'full');
    const info = mac.services.connect.connectInfo()!;
    const session = new RelaySession({ connectId: info.connectId, macKey: fromBase64Url(info.connectKey)!, relayUrl: relays[0]!.url, WebSocketImpl: WebSocket as never });
    const ask = (command: string, signal?: AbortSignal) => session.request({ method: 'POST', path: '/api/link/control', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } }, Buffer.from(JSON.stringify({ bot: { id: bot.id, name: bot.name }, op: { kind: 'run', command } })), { signal });
    const stop = new AbortController();
    const mark = join(home, 'still-running');
    const long = ask(process.platform === 'win32' ? `Start-Sleep 5; New-Item '${mark}'` : `sleep 5; touch '${mark}'`, stop.signal);
    await until(() => !!mac.services.desktopControl.status().active?.busy);
    stop.abort();
    await expect(long).rejects.toThrow(/Aborted/);
    await until(() => !mac.services.desktopControl.status().active?.busy, 4000);
    // others may go on: nobody pressed Stop here
    expect(mac.services.desktopControl.status().paused).toBe(false);
    expect((await ask('echo next')).status).toBe(200);
    await new Promise((r) => setTimeout(r, 5500));
    expect(existsSync(mark)).toBe(false);
    session.close();
  }, SHELL_MS);

  it('refuses a command no level allows, at full too', async () => {
    const { mac, cloud, linkId, bot, ctx, home, bar } = await linked();
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'full');
    for (const command of ['rm -rf ~', `rm -rf ${home}`]) await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'run', command })).rejects.toThrow(/never allows this command/);
    expect(bar.show).not.toHaveBeenCalled();
  }, SHELL_MS);

  it('is ended by Stop, and every bot is refused until the person resumes', async () => {
    const { mac, cloud, bar, linkId, bot, ctx } = await linked();
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'full');
    const running = cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'sleep 30' });
    await until(() => !!mac.services.desktopControl.status().active?.busy);
    mac.services.desktopControl.stop();
    const r = await running;
    expect(r).toMatchObject({ ok: false, stopped: true });
    expect(bar.hide).toHaveBeenCalled();
    expect(mac.services.macLink.status().control).toMatchObject({ paused: true, last: { what: 'sleep 30' } });
    await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo hi' })).rejects.toThrow(/pressed Stop/);
    mac.services.desktopControl.resume();
    expect((await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: 'echo back' })).ok).toBe(true);
  }, SHELL_MS);

  it('keeps a fresh session whose first step outlasts the time a stream has to prove itself', async () => {
    const { mac, cloud, linkId, bot, ctx } = await linked({}, 150);
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'full');
    const r = await cloud.services.macFiles.agentControl(ctx, { kind: 'run', command: process.platform === 'win32' ? 'Start-Sleep -Milliseconds 400; echo slow' : 'sleep 0.4; echo slow' });
    expect(r.stdout).toContain('slow');
  }, SHELL_MS);

  it('opens only web and mail addresses in the browser, never the clipboard, and says when the screen can’t be used', async () => {
    const opened: string[] = [];
    const { mac, cloud, linkId, bot, ctx } = await linked({ openExternal: (u) => { opened.push(u); } });
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'full');
    expect((await cloud.services.macFiles.agentControl(ctx, { kind: 'open', url: 'https://example.com/a' })).ok).toBe(true);
    expect(opened).toEqual(['https://example.com/a']);
    await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'open', url: 'file:///etc/passwd' })).rejects.toThrow(/Only web/);
    await expect(cloud.services.macFiles.agentControl(ctx, { kind: 'act', action: { type: 'clipboard', detail: '{"op":"read"}' } })).rejects.toThrow(/clipboard/);
    // no computer-use backend in tests: the screen is refused in words
    expect(await codeOf(cloud.services.macFiles.agentControl(ctx, { kind: 'screenshot' }))).toMatch(/unavailable|forbidden/);
  });

  it('forgets a link’s bots when the link is taken back', async () => {
    const { mac, linkId, bot } = await linked();
    mac.services.desktopControl.setLevel(linkId, bot.id, bot.name, 'ask');
    expect(mac.services.macLink.status().control!.bots).toHaveLength(1);
    mac.services.macLink.revoke(linkId);
    expect(mac.services.macLink.status().control!.bots).toEqual([]);
    // a level of off for one that never asked is nothing to keep
    mac.services.desktopControl.setLevel(linkId, 'b_x', 'X', 'off');
    expect(mac.services.desktopControl.status().bots).toEqual([]);
  });
});

describe('the pieces', () => {
  it('runs in the person’s own login shell, without AppuBot’s variables, and keeps the end of long output', () => {
    expect(shellFor('win32', 'dir', { SystemRoot: 'C:\\Windows' })).toEqual({ file: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'dir'] });
    expect(shellFor('darwin', 'ls', {})).toEqual({ file: '/bin/zsh', args: ['-lc', 'ls'] });
    expect(shellFor('linux', 'ls', { SHELL: '/usr/bin/fish' })).toEqual({ file: '/usr/bin/fish', args: ['-lc', 'ls'] });
    expect(shellFor('linux', 'ls', { SHELL: 'fish' }).file).toBe('/bin/bash');
    expect(commandEnv({ PATH: '/bin', APPUBOT_TOKEN: 'x', ELECTRON_RUN_AS_NODE: '1' })).toEqual({ PATH: '/bin' });
    expect(tail('abcdef', 4)).toBe('…def');
    expect(tail('abc', 4)).toBe('abc');
    expect(openableUrl('mailto:a@b.c')).toBe(true);
    expect(openableUrl('javascript:alert(1)')).toBe(false);
    expect(describeOp({ kind: 'run', command: 'git   status\n' })).toBe('git status');
  });
});
