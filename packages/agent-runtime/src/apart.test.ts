/**
 * A session started `apart` (macOS: a bot without computer use): an agent of its own starts through the launcher; an
 * adapter that runs on the app itself stays as it is, and the CLI it drives starts through the launcher instead; the
 * commands it runs in the client's terminals start through it too. A launcher here stands in for `appubot-spawn`: it
 * notes what it starts, then becomes it.
 */
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apartSpec, createAgentRuntime, launcherScript, type AgentRuntime, type TurnOp } from './index';

const FAKE = resolve(fileURLToPath(new URL('.', import.meta.url)), '../test/fake-agent.mjs');

describe.skipIf(process.platform === 'win32')('a session started apart', () => {
  let dir: string;
  let launcher: string;
  let started: string;
  const runtimes: AgentRuntime[] = [];

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'appubot-apart-'));
    launcher = join(dir, 'launcher.sh');
    started = join(dir, 'started.txt');
    writeFileSync(launcher, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${started}'\nexec "$@"\n`);
    chmodSync(launcher, 0o755);
  });
  afterAll(async () => {
    for (const r of runtimes) await r.shutdown();
    rmSync(dir, { recursive: true, force: true });
  });

  async function say(id: string, apart: boolean, text: string): Promise<string> {
    const ops: TurnOp[] = [];
    const rt = createAgentRuntime({
      hooks: { requestPermission: async () => 'allow', onTurnOp: (_s, op) => ops.push(op), onSessionState: () => {}, log: () => {} },
      apart: { launcher },
      dataDir: join(dir, 'data'),
    });
    runtimes.push(rt);
    rt.setProviders([{ id, name: 'Fake', command: '$node', args: [FAKE], env: {} }]);
    const info = await rt.createSession({ providerId: id, cwd: dir, apart });
    await rt.prompt(info.id, [{ type: 'text', text }]);
    return ops.flatMap((o) => (o.op === 'delta' ? [o.delta] : [])).join('');
  }

  const lines = (): string[] => { try { return readFileSync(started, 'utf8').trim().split('\n'); } catch { return []; } };

  it('starts the commands in its terminals through the launcher', async () => {
    rmSync(started, { force: true });
    expect(await say('fake', true, 'term:echo from-terminal')).toBe('from-terminal');
    // the adapter on the app itself as before, then its terminal's shell through the launcher
    expect(lines()).toHaveLength(1);
  }, 30_000);

  /** Claude Code's bundled adapter, its CLI a stand-in that notes it ran: the session goes no further */
  async function claude(apart: boolean): Promise<void> {
    const rt = createAgentRuntime({
      hooks: { requestPermission: async () => 'allow', onTurnOp: () => {}, onSessionState: () => {}, log: () => {} },
      apart: { launcher },
      dataDir: join(dir, 'data'),
    });
    runtimes.push(rt);
    rt.setProviders([{ id: 'claude-code', name: 'Claude Code', command: '$node', args: [], env: { CLAUDE_CODE_EXECUTABLE: cli } }]);
    await rt.createSession({ providerId: 'claude-code', cwd: dir, apart }).catch(() => undefined);
  }
  const cli = '/bin/sh-cli-stand-in';

  it('starts the CLI an adapter drives through the launcher', async () => {
    rmSync(started, { force: true });
    await claude(true);
    expect(lines()).toContain(cli);
    const wrapper = join(dir, 'data', 'apart', readdirSync(join(dir, 'data', 'apart'))[0]!);
    expect(readFileSync(wrapper, 'utf8')).toBe(launcherScript(launcher, cli));
  }, 30_000);

  it('starts as before otherwise', async () => {
    rmSync(started, { force: true });
    expect(await say('fake', false, 'term:echo plain')).toBe('plain');
    await claude(false);
    expect(lines()).toEqual([]);
  }, 30_000);

  it('starts an agent of its own through the launcher', () => {
    const wrapper = (p: string) => `/data/apart/${p.split('/').pop()}`;
    expect(apartSpec({ command: '/usr/local/bin/opencode', args: ['acp'], env: {} }, '/app/MacOS/appubot-spawn', '/app/MacOS/AppuBot'))
      .toEqual({ command: '/app/MacOS/appubot-spawn', args: ['/usr/local/bin/opencode', 'acp'], env: {}, launcher: '/app/MacOS/appubot-spawn' });
    expect(apartSpec({ command: '/app/MacOS/AppuBot', args: ['adapter.js'], env: { CODEX_PATH: '/usr/local/bin/codex' } }, '/app/MacOS/appubot-spawn', '/app/MacOS/AppuBot', { env: 'CODEX_PATH', wrapper }))
      .toEqual({ command: '/app/MacOS/AppuBot', args: ['adapter.js'], env: { CODEX_PATH: '/data/apart/codex' }, launcher: '/app/MacOS/appubot-spawn' });
    expect(launcherScript("/a b/spawn", "/it's/claude")).toBe(`#!/bin/sh\nexec '/a b/spawn' '/it'\\''s/claude' "$@"\n`);
  });
});
