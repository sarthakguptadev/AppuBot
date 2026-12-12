/**
 * A session started `apart` (macOS: a bot without computer use) starts through the launcher, on the Helper where it
 * would run on the app itself, and so do the commands it runs in the client's terminals. A launcher here stands in for
 * `appubot-spawn`: it notes what it starts, then becomes it.
 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { apartSpec, createAgentRuntime, type AgentRuntime, type TurnOp } from './index';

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

  async function say(apart: boolean, text: string): Promise<string> {
    const ops: TurnOp[] = [];
    const rt = createAgentRuntime({
      hooks: { requestPermission: async () => 'allow', onTurnOp: (_s, op) => ops.push(op), onSessionState: () => {}, log: () => {} },
      apart: { launcher, nodeExecutable: process.execPath },
    });
    runtimes.push(rt);
    rt.setProviders([{ id: 'fake', name: 'Fake', command: '$node', args: [FAKE], env: {} }]);
    const info = await rt.createSession({ providerId: 'fake', cwd: dir, apart });
    await rt.prompt(info.id, [{ type: 'text', text }]);
    return ops.flatMap((o) => (o.op === 'delta' ? [o.delta] : [])).join('');
  }

  const lines = (): string[] => { try { return readFileSync(started, 'utf8').trim().split('\n'); } catch { return []; } };

  it('starts the agent and its terminals through the launcher', async () => {
    rmSync(started, { force: true });
    expect(await say(true, 'term:echo from-terminal')).toBe('from-terminal');
    // the agent on the Helper (here this node), then its terminal's shell
    expect(lines()).toHaveLength(2);
    expect(lines()[0]).toBe(process.execPath);
  }, 30_000);

  it('starts as before otherwise', async () => {
    rmSync(started, { force: true });
    expect(await say(false, 'term:echo plain')).toBe('plain');
    expect(lines()).toEqual([]);
  }, 30_000);

  it('runs a "$node" agent on the Helper, any other as it is', () => {
    const apart = { launcher: '/app/MacOS/appubot-spawn', nodeExecutable: '/app/Helper' };
    expect(apartSpec({ command: '/app/MacOS/AppuBot', args: ['adapter.js'], env: {} }, apart, '/app/MacOS/AppuBot'))
      .toEqual({ command: '/app/MacOS/appubot-spawn', args: ['/app/Helper', 'adapter.js'], env: {}, launcher: '/app/MacOS/appubot-spawn' });
    expect(apartSpec({ command: '/usr/local/bin/codex', args: ['acp'], env: {} }, apart, '/app/MacOS/AppuBot'))
      .toEqual({ command: '/app/MacOS/appubot-spawn', args: ['/usr/local/bin/codex', 'acp'], env: {}, launcher: '/app/MacOS/appubot-spawn' });
  });
});
