/** A routine's runs are kept, each with its chat and reply, and read back for a span of time with how each went. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { runStatus } from './routines';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-routine-runs-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => (runtime = new FakeRuntime(hooks)),
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null,
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
  runtime.reply = () => 'done';
});

afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe('routine runs', () => {
  it('tell how a run went from its reply', () => {
    const at = 1_000_000;
    expect(runStatus(undefined, at, at + 60_000)).toBe('running');
    expect(runStatus(undefined, at, at + 60 * 60_000)).toBe('failed');
    expect(runStatus({ status: 'streaming' }, at)).toBe('running');
    expect(runStatus({ status: 'complete' }, at)).toBe('succeeded');
    expect(runStatus({ status: 'complete', error: 'quota' }, at)).toBe('failed');
    expect(runStatus({ status: 'error' }, at)).toBe('failed');
    expect(runStatus({ status: 'cancelled' }, at)).toBe('cancelled');
  });

  it('keeps each run with its chat, and reads them back for a span', async () => {
    const r = core.services.routines.create({ botId: bot.id, name: 'Brief', prompt: 'Morning brief', schedule: '0 9 * * *', enabled: true, deliverTo: 'thread' });
    const before = Date.now();
    const thread = await core.services.routines.run(r.id);
    await until(() => core.services.routines.runs(before, Date.now() + 1).some((x) => x.routineId === r.id && x.status === 'succeeded'));
    const runs = core.services.routines.runs(before, Date.now() + 1);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ routineId: r.id, botId: bot.id, threadId: thread.id, status: 'succeeded' });
    expect(core.services.routines.runs(0, before)).toEqual([]);
    core.services.routines.delete(r.id);
  });

  it('marks a run started by hand, and not one at its time', async () => {
    const r = core.services.routines.create({ botId: bot.id, name: 'Digest', prompt: 'Digest', schedule: '0 9 * * *', enabled: true, deliverTo: 'thread' });
    const before = Date.now();
    await core.services.routines.run(r.id);
    await core.services.routines.run(r.id, { due: true });
    const runs = core.services.routines.runs(before, Date.now() + 1).filter((x) => x.routineId === r.id);
    expect(runs.map((x) => !!x.manual)).toEqual([true, false]);
    core.services.routines.delete(r.id);
  });
});
