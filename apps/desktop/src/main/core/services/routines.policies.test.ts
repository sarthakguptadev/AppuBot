/**
 * Routines that run once, read in a set zone, open a new chat per run, wait for a usage limit or skip it, and run a
 * missed time when the computer is back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { cronAt, lastDueOf } from './routines';

let core: Core;
let runtime: FakeRuntime;
let root: string;
let bot: Bot;

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-routine-policies-'));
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

const base = () => ({ botId: bot.id, name: 'R', prompt: 'Do it', schedule: '0 9 * * *', enabled: true, deliverTo: 'thread' as const });

describe('routine policies', () => {
  it('writes a one-off as its minute and day, in its zone', () => {
    const at = Date.UTC(2031, 0, 10, 16, 0);
    expect(cronAt(at, 'UTC')).toBe('0 16 10 1 *');
    expect(cronAt(at, 'Asia/Kolkata')).toBe('30 21 10 1 *');
    expect(lastDueOf({ schedule: '0 16 10 1 *', once: at, timeZone: 'UTC' }, at - 1)).toBeNull();
    expect(lastDueOf({ schedule: '0 16 10 1 *', once: at, timeZone: 'UTC' }, at + 1)).toBe(at);
    expect(lastDueOf({ schedule: '0 9 * * *', timeZone: 'UTC' }, Date.UTC(2031, 0, 10, 10, 0))).toBe(Date.UTC(2031, 0, 10, 9, 0));
  });

  it('keeps a one-off, refuses one in the past and an unknown zone, and lets an older app make it repeat', () => {
    const at = Date.now() + 3_600_000;
    const r = core.services.routines.create({ ...base(), once: at, timeZone: 'UTC' });
    expect(r).toMatchObject({ once: at, timeZone: 'UTC', schedule: cronAt(at, 'UTC'), nextRunAt: at });
    expect(() => core.services.routines.create({ ...base(), once: Date.now() - 60_000 })).toThrow();
    expect(() => core.services.routines.create({ ...base(), timeZone: 'Mars/Olympus' })).toThrow();
    // the same schedule sent back (only the name changed): still a one-off
    expect(core.services.routines.update(r.id, { name: 'Renamed', schedule: r.schedule }).once).toBe(at);
    // a repeating schedule picked where one-offs aren't known: it repeats
    const daily = core.services.routines.update(r.id, { schedule: '0 8 * * *' });
    expect(daily.once).toBeUndefined();
    expect(daily.schedule).toBe('0 8 * * *');
    // and back to a one-off, then made to repeat by clearing it
    expect(core.services.routines.update(r.id, { once: at }).schedule).toBe(cronAt(at, 'UTC'));
    expect(core.services.routines.update(r.id, { once: null, schedule: '0 7 * * 1' })).toMatchObject({ schedule: '0 7 * * 1' });
    expect(core.services.routines.list().find((x) => x.id === r.id)!.once).toBeUndefined();
    core.services.routines.delete(r.id);
  });

  it('switches a one-off off once it ran, in a chat of its own when asked', async () => {
    const at = Date.now() + 3_600_000;
    const r = core.services.routines.create({ ...base(), once: at, newThread: true });
    const main = core.services.threads.chatFor(bot.id);
    core.services.routines.start({ now: at + 1000 }); // the computer comes back after its time: a one-off runs what it missed
    await until(() => core.services.routines.list().find((x) => x.id === r.id)?.lastRunAt !== undefined);
    const after = core.services.routines.list().find((x) => x.id === r.id)!;
    expect(after.enabled).toBe(false);
    expect(after.nextRunAt).toBeUndefined();
    expect(after.lastThreadId).not.toBe(main.id);
    expect(core.services.threads.require(after.lastThreadId!)).toMatchObject({ routineId: r.id, title: 'R' });
    core.services.routines.delete(r.id);
  });

  it('runs a missed time when the computer is back only when asked', async () => {
    const now = Date.now();
    const ask = core.services.routines.create({ ...base(), schedule: '* * * * *', onMissed: 'once' });
    const skip = core.services.routines.create({ ...base(), schedule: '* * * * *' });
    // made an hour ago (a routine made after its last minute has nothing to catch up)
    core.ctx.store.routines.update((l) => l.map((x) => (x.id === ask.id || x.id === skip.id ? { ...x, createdAt: now - 3_600_000 } : x)));
    core.services.routines.start({ now: now + 30 * 60_000, catchUp: false });
    await until(() => core.services.routines.list().find((x) => x.id === ask.id)?.lastRunAt !== undefined);
    expect(core.services.routines.list().find((x) => x.id === skip.id)?.lastRunAt).toBeUndefined();
    core.services.routines.delete(ask.id);
    core.services.routines.delete(skip.id);
  });

  it('waits for a usage limit to reset, or skips that run', async () => {
    const chat = core.services.chat as unknown as { limitedUntil: (id: string) => { until?: number } | undefined };
    const real = chat.limitedUntil;
    chat.limitedUntil = () => ({ until: Date.now() + 3_600_000 });
    try {
      const wait = core.services.routines.create({ ...base() });
      const skip = core.services.routines.create({ ...base(), onLimit: 'skip' });
      const from = Date.now();
      core.services.routines.due(wait.id);
      core.services.routines.due(skip.id);
      await until(() => core.services.routines.runs(from, Date.now() + 1).some((x) => x.routineId === skip.id));
      expect(core.services.routines.runs(from, Date.now() + 1).find((x) => x.routineId === skip.id)?.status).toBe('skipped');
      expect(core.services.routines.list().find((x) => x.id === wait.id)?.lastRunAt).toBeUndefined();
      expect(core.services.routines.runs(from, Date.now() + 1).some((x) => x.routineId === wait.id)).toBe(false);
      // Run now doesn't wait
      await core.services.routines.run(wait.id);
      expect(core.services.routines.list().find((x) => x.id === wait.id)?.lastRunAt).toBeDefined();
      core.services.routines.delete(wait.id);
      core.services.routines.delete(skip.id);
    } finally {
      chat.limitedUntil = real;
    }
  });
});
