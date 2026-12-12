/**
 * Each person on a team's cloud computer as an OS user of their own (`CoreDeps.memberUsers`), with real users and the
 * gateway as it runs on the computer: as the computer's own user (node), in the people's groups and the system folder's,
 * able to start programs as another user and nothing more. Ada's agent runs as Ada and can't read Bo's keys, Vault, apps,
 * home, bot folder or browser profile, nor the data folder; a team bot's agent (node's) can't read either person's; Bo's
 * bot's browser runs as Bo, listens on no port, and Ada can't look into it. What each had from before (their sign-ins
 * in the data folder, their bots' folders in the bots' folder) moves to them once the computer sorts logins by person.
 *
 * Needs the users made for it, and this process run as `node` of them: `APPUBOT_TEST_MEMBER_USERS` is
 * `{"ada":{"uid":…,"gid":…,"home":"…"},"bo":{…},"node":{…},"systemDir":"…"}`, each person's home theirs (2770), the
 * system folder root's and the system group's (0770); `APPUBOT_TEST_NODE` a node binary without capabilities, for
 * the agents. Skipped everywhere else.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Bot } from '@appubot/protocol';
import { createAgentRuntime, type AgentRuntime, type RunAs } from '@appubot/agent-runtime';
import { createCore, type Core } from './app';
import type { CoreDeps, MemberUser } from './context';
import { FakeRuntime } from './testing/fakeRuntime';
import { silentLogger } from './util';
import { memberScope } from './services/logins';
import { browserCandidates } from './services/browser/chromium';

type Users = { ada: MemberUser; bo: MemberUser; node: MemberUser; systemDir: string };
const users = process.env.APPUBOT_TEST_MEMBER_USERS ? JSON.parse(process.env.APPUBOT_TEST_MEMBER_USERS) as Users : null;
const FAKE = resolve(fileURLToPath(new URL('.', import.meta.url)), '../../../../../packages/agent-runtime/test/fake-agent.mjs');
const CLOUD: CoreDeps['cloud'] = { publicUrl: 'https://ab12cd34ef.agent37.app', controlToken: 'ctl', backendUrl: 'https://cloud.test', backendToken: 'bk', maxLiveSessions: 6 };

describe.skipIf(!users || process.geteuid?.() !== users.node.uid)('each person as an OS user of their own', () => {
  let core: Core;
  let root: string;
  let runtime: AgentRuntime;
  let ada: Bot;
  let bo: Bot;
  const said = new Map<string, string>();
  const scope = { ada: memberScope('acc_ada'), bo: memberScope('acc_bo') };

  /** what an agent run under `who`'s logins answers to a probe; `team`: a team bot's, as the computer's own user */
  async function probe(who: 'ada' | 'bo' | 'team', ask: { read?: string[]; list?: string[]; write?: string[] }) {
    const node: RunAs = { uid: users!.node.uid, gid: users!.node.gid };
    const login = who === 'team' ? { runAs: node } : core.services.logins.loginEnv(scope[who]);
    const cwd = who === 'team' ? root : (who === 'ada' ? ada : bo).workspace;
    const info = await runtime.createSession({ providerId: 'fake', cwd, ...login });
    said.set(info.id, '');
    await runtime.prompt(info.id, [{ type: 'text', text: 'probe:' + JSON.stringify(ask) }]);
    await runtime.closeSession(info.id);
    return JSON.parse(said.get(info.id)!) as { uid: number; home: string; read: Record<string, string>; list: Record<string, string>; write: Record<string, string> };
  }
  const denied = (r: { read: Record<string, string>; list: Record<string, string>; write: Record<string, string> }) => {
    for (const [f, v] of Object.entries({ ...r.read, ...r.list, ...r.write })) expect(v, f).toBe('EACCES');
  };

  beforeAll(async () => {
    // the gateway's umask on the computer: what it makes in a person's folders is theirs to use through the group
    process.umask(0o007);
    root = mkdtempSync(join(tmpdir(), 'appubot-users-'));
    chmodSync(root, 0o711);
    const dataDir = join(root, 'data');
    const homes: Record<string, MemberUser> = { [scope.ada]: users!.ada, [scope.bo]: users!.bo };
    // what each person had before: their sign-ins under the data folder
    for (const who of ['ada', 'bo'] as const) {
      const old = join(dataDir, 'members', 'acc_' + who);
      mkdirSync(join(old, 'home', '.claude'), { recursive: true, mode: 0o700 });
      writeFileSync(join(old, 'home', '.claude', '.credentials.json'), '{"token":"' + who + '"}', { mode: 0o600 });
      writeFileSync(join(old, 'agent-keys.json'), JSON.stringify({ 'claude-code': { ANTHROPIC_API_KEY: who + '-key' } }), { mode: 0o600 });
    }
    // an agent installed on the computer (as the gateway installs them: only its own, umask 007)
    mkdirSync(join(dataDir, 'agents', 'tool', 'bin'), { recursive: true });
    writeFileSync(join(dataDir, 'agents', 'tool', 'bin', 'tool'), '#!/bin/sh\n', { mode: 0o770 });
    core = createCore({
      paths: { dataDir, systemDir: users!.systemDir, botsRoot: join(root, 'bots'), filesDir: join(dataDir, 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
      runtime: (hooks) => new FakeRuntime(hooks),
      openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: false, error: 'headless' }),
      version: '2026.12.12', hostName: 'Acme', log: silentLogger, validate: true, port: 0, quiet: true,
      computerBackends: () => [], helperTransport: () => null,
      cloud: CLOUD,
      memberUsers: (s) => homes[s],
    });
    await core.start();
    core.services.system.setCloudState({ state: 'ok', logins: 'shared' });
    // their bots, made while the computer's logins were shared: in the bots' folder
    ada = core.services.bots.create({ name: 'Ada bot', providerId: 'claude-code' } as never, { memberId: 'acc_ada' });
    bo = core.services.bots.create({ name: 'Bo bot', providerId: 'claude-code' } as never, { memberId: 'acc_bo' });
    expect(ada.workspace).toBe(join(root, 'bots', 'ada-bot'));
    // the team's computer starts sorting logins by person: each person's bot goes to them
    core.services.system.setCloudState({ state: 'ok', logins: 'own' });
    ada = core.services.bots.require(ada.id);
    bo = core.services.bots.require(bo.id);
    for (const who of ['ada', 'bo'] as const) {
      writeFileSync(join(core.services.logins.dirOf(scope[who]), 'apps.json'), JSON.stringify({ token: who + '-apps' }), { mode: 0o600 });
      core.services.vault.save({ kind: 'login', name: who + ' bank', username: who, secrets: { password: who + '-pw' } } as never, scope[who]);
    }
    runtime = createAgentRuntime({
      dataDir: join(root, 'runtime'),
      hooks: {
        requestPermission: async () => 'allow',
        onTurnOp: (sid, op) => { if (op.op === 'delta') said.set(sid, (said.get(sid) ?? '') + op.delta); },
        onSessionState: () => undefined,
        log: () => undefined,
      },
    });
    runtime.setProviders([{ id: 'fake', name: 'Fake', command: process.env.APPUBOT_TEST_NODE || '$node', args: [FAKE], env: {} }]);
  }, 60_000);

  afterAll(async () => {
    await runtime?.shutdown();
    await core?.stop();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it('their files from before moved to them: sign-ins to their home, keys out of the data folder, bots’ folders home', () => {
    expect(ada.workspace).toBe(join(users!.ada.home, 'AppuBot', 'ada-bot'));
    expect(bo.workspace).toBe(join(users!.bo.home, 'AppuBot', 'bo-bot'));
    expect(existsSync(join(root, 'bots', 'ada-bot'))).toBe(false);
    expect(readFileSync(join(users!.ada.home, '.claude', '.credentials.json'), 'utf8')).toContain('ada');
    expect(core.services.logins.dirOf(scope.ada).startsWith(users!.systemDir)).toBe(true);
    expect(readFileSync(join(core.services.logins.dirOf(scope.ada), 'agent-keys.json'), 'utf8')).toContain('ada-key');
    expect(existsSync(join(root, 'data', 'members', 'acc_ada'))).toBe(false);
  });

  it('a person’s agent runs as them, in their home, and works in its bot’s folder', async () => {
    const r = await probe('ada', {
      read: [join(users!.ada.home, '.claude', '.credentials.json'), join(ada.workspace, 'MEMORY.md'), join(core.ctx.paths.dataDir, 'agents', 'tool', 'bin', 'tool')],
      write: [join(ada.workspace, 'inbox', 'note.txt')],
    });
    expect(r.uid).toBe(users!.ada.uid);
    expect(r.home).toBe(users!.ada.home);
    expect(Object.values(r.read)).toEqual(['ok', 'ok', 'ok']);
    expect(Object.values(r.write)).toEqual(['ok']);
  }, 60_000);

  it('it can’t read another person’s keys, Vault, apps, sign-ins or bot folder, nor the computer’s data', async () => {
    const boDir = core.services.logins.dirOf(scope.bo);
    const r = await probe('ada', {
      read: [join(boDir, 'agent-keys.json'), join(boDir, 'vault.json'), join(boDir, 'apps.json'), join(users!.bo.home, '.claude', '.credentials.json'), join(bo.workspace, 'MEMORY.md'), join(bo.workspace, 'CLAUDE.md')],
      list: [boDir, users!.bo.home, bo.workspace, core.ctx.paths.dataDir, join(core.ctx.paths.dataDir, 'members')],
      write: [join(bo.workspace, 'inbox', 'planted.txt'), join(users!.bo.home, '.claude', 'settings.json')],
    });
    denied(r);
    expect(existsSync(join(boDir, 'vault.json'))).toBe(true);
    // and Bo's own agent reads them
    const own = await probe('bo', { read: [join(users!.bo.home, '.claude', '.credentials.json'), join(bo.workspace, 'MEMORY.md')] });
    expect(own.uid).toBe(users!.bo.uid);
    expect(Object.values(own.read)).toEqual(['ok', 'ok']);
  }, 60_000);

  it('a team bot’s agent, the computer’s own user, can’t read anyone’s either', async () => {
    const r = await probe('team', {
      read: (['ada', 'bo'] as const).flatMap((who) => [join(core.services.logins.dirOf(scope[who]), 'agent-keys.json'), join(core.services.logins.dirOf(scope[who]), 'vault.json'), join(users![who].home, '.claude', '.credentials.json'), join((who === 'ada' ? ada : bo).workspace, 'MEMORY.md')]),
      list: [users!.systemDir, users!.ada.home, users!.bo.home, ada.workspace, bo.workspace],
      write: [join(ada.workspace, 'CLAUDE.md'), join(users!.bo.home, '.bashrc')],
    });
    expect(r.uid).toBe(users!.node.uid);
    denied(r);
  }, 60_000);

  const chrome = process.env.APPUBOT_TEST_BROWSER || browserCandidates()[0];
  it.skipIf(!chrome)('a bot’s browser runs as its person, listens on no port, and the other person can’t look into it', async () => {
    const svc = core.services.browsers;
    svc.binaryPath = chrome!;
    const r = await svc.act(bo.id, undefined, { do: 'open', url: 'about:blank' } as never);
    expect(r.ok, r.text).toBe(true);
    const profile = svc.profileDir(bo.id);
    expect(profile.startsWith(users!.bo.home)).toBe(true);
    const pids = readdirSync('/proc').filter((d) => /^\d+$/.test(d)).filter((pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(profile); } catch { return false; } });
    expect(pids.length).toBeGreaterThan(0);
    for (const pid of pids) expect(Number(/^Uid:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))?.[1]), `browser process ${pid}`).toBe(users!.bo.uid);
    // no socket of Bo's listens (the kernel's table names each socket's user; Bo's processes are out of this one's reach)
    for (const f of ['/proc/net/tcp', '/proc/net/tcp6']) {
      for (const line of readFileSync(f, 'utf8').split('\n').slice(1)) {
        const c = line.trim().split(/\s+/);
        expect(c[3] === '0A' && Number(c[7]) === users!.bo.uid, `${f}: ${line}`).toBe(false);
      }
    }
    const look = await probe('ada', { read: [`/proc/${pids[0]}/environ`, join(profile, 'Local State')], list: [profile] });
    denied(look);
    // nor can a team bot's agent, the computer's own user
    denied(await probe('team', { read: [`/proc/${pids[0]}/environ`, join(profile, 'Local State')], list: [profile] }));
    await svc.close(bo.id, false);
  }, 90_000);
});
