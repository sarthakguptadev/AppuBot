/** What a person's own computer keeps of the routines it couldn't run in time: which, why, and when they ran after all. */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Bot, Routine } from '@appubot/protocol';
import { createCore, type Core } from '../app';
import { FakeRuntime } from '../testing/fakeRuntime';
import { silentLogger } from '../util';
import { lastDueOf, whyMissed } from './routines';

let core: Core;
let root: string;
let bot: Bot;
let systemStopping = false;
const HOUR = 3_600_000;

const until = async (test: () => boolean, ms = 15_000) => {
  const end = Date.now() + ms;
  while (!test()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'appubot-routines-missed-'));
  core = createCore({
    paths: { dataDir: join(root, 'data'), botsRoot: join(root, 'bots'), filesDir: join(root, 'data', 'files'), logsDir: join(root, 'logs'), bridgePath: '/nonexistent/bridge.mjs' },
    runtime: (hooks) => { const f = new FakeRuntime(hooks); f.reply = () => 'done'; return f; },
    openExternal: () => undefined, openTerminal: () => undefined, nativeNotify: async () => ({ shown: true }),
    version: '0.0.0-test', hostName: 'Test', log: silentLogger, validate: true, port: 0, quiet: true,
    computerBackends: () => [], helperTransport: () => null, systemStopping: () => systemStopping,
  });
  await core.start();
  bot = core.services.bots.list()[0]!;
});
afterEach(() => { for (const r of core.services.routines.list()) core.services.routines.delete(r.id); });
afterAll(async () => {
  await core.stop();
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** a routine planned for its last time before now, as the app left it */
function planned(o: Partial<Routine> = {}): { id: string; at: number } {
  const r = core.services.routines.create({ botId: bot.id, name: 'Morning trips', prompt: 'Do it', schedule: '0 * * * *', enabled: true, deliverTo: 'thread', ...(o.onMissed ? { onMissed: o.onMissed } : {}) });
  const at = lastDueOf(r, Date.now() + HOUR)!;
  core.ctx.store.routines.update((l) => l.map((x) => (x.id === r.id ? { ...x, createdAt: at - 24 * HOUR, nextRunAt: at, ...o } : x)));
  return { id: r.id, at };
}
const missed = () => core.services.routines.missedRuns();

describe('why a run was missed', () => {
  const at = 1_000_000;
  it('the computer was off only where it started since, and ended the app or lost its power', () => {
    expect(whyMissed(at, at + 1, { startedAt: 1, stoppedAt: at - 1, bySystem: true })).toBe('off');
    expect(whyMissed(at, at + 1, { startedAt: 1 })).toBe('off');
  });
  it('else AppuBot was closed', () => {
    // the person quit it, then turned the computer off
    expect(whyMissed(at, at + 1, { startedAt: 1, stoppedAt: at - 1 })).toBe('closed');
    // the computer was on again by then
    expect(whyMissed(at, at - 1, { startedAt: 1, stoppedAt: at - 10, bySystem: true })).toBe('closed');
    // a version that kept nothing
    expect(whyMissed(at, at + 1, null)).toBe('closed');
  });
});

describe('routines missed while AppuBot was not running', () => {
  it('keeps one that did not run, and forgets it once it runs', async () => {
    const r = planned();
    core.ctx.store.appRun.set({ startedAt: 1, stoppedAt: 2, bySystem: true });
    core.services.routines.start({ now: r.at + 30 * 60_000, bootedAt: r.at + 60_000 });
    expect(missed()).toEqual([{ routineId: r.id, botId: bot.id, name: 'Morning trips', at: r.at, found: r.at + 30 * 60_000, why: 'off' }]);
    expect(core.services.system.info().missedRuns).toHaveLength(1);
    await core.services.routines.run(r.id);
    expect(missed()).toEqual([]);
    expect(core.services.system.info().missedRuns).toBeUndefined();
  });

  it('says when one asked to run late did', async () => {
    const r = planned({ onMissed: 'once' });
    const from = Date.now();
    core.services.routines.start({ now: r.at + 30 * 60_000, bootedAt: 0 });
    await until(() => missed().length > 0);
    expect(missed()[0]).toMatchObject({ routineId: r.id, at: r.at, why: 'closed' });
    expect(missed()[0]!.ranAt).toBeGreaterThanOrEqual(from);
  });

  it('keeps nothing of one that ran in its first two minutes, was skipped while the app was here, or is off', async () => {
    const soon = planned({ onMissed: 'once' });
    core.services.routines.start({ now: soon.at + 30_000 });
    await until(() => core.services.routines.list()[0]!.lastRunAt !== undefined);
    await new Promise((r) => setTimeout(r, 20));
    expect(missed()).toEqual([]);
    core.services.routines.delete(soon.id);
    const moved = planned();
    core.ctx.store.routines.update((l) => l.map((x) => (x.id === moved.id ? { ...x, nextRunAt: moved.at + HOUR } : x)));
    planned({ enabled: false });
    core.services.routines.start({ now: moved.at + 30 * 60_000 });
    expect(missed()).toEqual([]);
  });

  it('moves the plan on for one that waits for a usage limit: it was not missed', async () => {
    const chat = core.services.chat as unknown as { limitedUntil: (id: string) => { until?: number } | undefined };
    const real = chat.limitedUntil;
    chat.limitedUntil = () => ({ until: Date.now() + HOUR });
    try {
      const r = planned();
      core.services.routines.start({ now: r.at - 1 });
      core.ctx.store.routines.update((l) => l.map((x) => ({ ...x, nextRunAt: 1 })));
      core.services.routines.due(r.id);
      expect(core.services.routines.list()[0]!.nextRunAt).toBeGreaterThan(Date.now());
    } finally { chat.limitedUntil = real; }
  });
});

it('a computer that slept through the minute ran it late', async () => {
  const at = Date.now() - 3 * HOUR;
  const r = planned({ nextRunAt: at });
  const wake = core.services.routines as unknown as { onTime: (id: string) => void };
  wake.onTime(r.id);
  await until(() => missed().length > 0);
  expect(missed()[0]).toMatchObject({ routineId: r.id, at, why: 'asleep' });
  expect(missed()[0]!.ranAt).toBeGreaterThan(at);
});

it('keeps how the app ended', () => {
  const end = (by: boolean) => { systemStopping = by; core.services.routines.start(); core.services.routines.stop(); return core.ctx.store.appRun.get(); };
  expect(end(false)).toEqual({ startedAt: expect.any(Number), stoppedAt: expect.any(Number) });
  expect(end(true)).toMatchObject({ bySystem: true });
  systemStopping = false;
  core.services.routines.start();
  expect(core.ctx.store.appRun.get()!.stoppedAt).toBeUndefined();
});
