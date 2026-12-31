/** The helper that feels a finger on the housing (notchTaps.ts): when it is started, started again, and left alone. */
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class Helper extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  kill = vi.fn();
  /** its last words are still in the pipe when it is gone */
  end(line?: string) {
    this.emit('exit', 0);
    if (line) this.stdout.write(`{"event":"${line}"}\n`);
    this.stdout.end();
    this.stdout.on('end', () => this.emit('close', 0));
  }
}
const h = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock('node:child_process', () => ({ spawn: h.spawn }));

const HOUR = 3_600_000;
let helpers: Helper[];
let watch: typeof import('./notchTaps').watchNotchTaps;
let missing: typeof import('./notchTaps').notchTapsMissing;
let calibrate: typeof import('./notchTaps').calibrateNotchTaps;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.resetModules();
  helpers = [];
  h.spawn.mockReset().mockImplementation(() => { const p = new Helper(); helpers.push(p); return p; });
  ({ watchNotchTaps: watch, notchTapsMissing: missing, calibrateNotchTaps: calibrate } = await import('./notchTaps'));
});
afterEach(() => { vi.useRealTimers(); });

const later = async () => { await new Promise((r) => setImmediate(r)); await vi.advanceTimersByTimeAsync(HOUR); };

describe('the helper that feels the taps', () => {
  it('tells of each tap until it is let go', async () => {
    const tap = vi.fn();
    const off = watch('/bin/helper', { tap }, 'standard');
    expect(h.spawn.mock.calls[0]!.slice(0, 2)).toEqual(['/bin/helper', ['notch-taps', 'standard']]);
    helpers[0]!.stdout.write('{"event":"notchTap"}\n{"event":"notchTap"}\n');
    await later();
    expect(tap).toHaveBeenCalledTimes(2);
    off();
    expect([helpers[0]!.kill.mock.calls.length, helpers[0]!.stdin.writableEnded]).toEqual([1, true]);
    helpers[0]!.end('notchTap');
    await later();
    expect([tap.mock.calls.length, helpers.length]).toEqual([2, 1]);
  });

  it('says so on a Mac without the sensors, and is not started again', async () => {
    const gone = vi.fn();
    const off = watch('/bin/helper', { tap: vi.fn(), missing: gone }, 'standard');
    helpers[0]!.end('notchTapsUnavailable');
    await later();
    expect([gone.mock.calls.length, missing()]).toEqual([1, true]);
    off();
    watch('/bin/helper', { tap: vi.fn(), missing: gone }, 'standard');
    await later();
    expect([gone.mock.calls.length, helpers.length]).toEqual([2, 1]);
  });

  it('is not started again when it isn\'t there', async () => {
    watch('/bin/helper', { tap: vi.fn() }, 'standard');
    helpers[0]!.emit('error', new Error('ENOENT'));
    helpers[0]!.emit('close', -2);
    await later();
    expect(helpers).toHaveLength(1);
  });

  it('is started five times at most when it keeps crashing, and afresh after a tap', async () => {
    watch('/bin/helper', { tap: vi.fn() }, 'standard');
    for (let i = 0; i < 4; i++) { helpers.at(-1)!.end(); await later(); }
    expect(helpers).toHaveLength(5);
    helpers.at(-1)!.stdout.write('{"event":"notchTap"}\n');
    await later();
    for (let i = 0; i < 5; i++) { helpers.at(-1)!.end(); await later(); }
    expect(helpers).toHaveLength(10);
    helpers.at(-1)!.end();
    await later();
    expect(helpers).toHaveLength(10);
  });
});

/** the arguments of each start */
const starts = () => h.spawn.mock.calls.map((c) => (c[1] as string[]).join(' '));
const says = async (line: string) => { helpers.at(-1)!.stdout.write(`${line}\n`); await new Promise((r) => setImmediate(r)); };

describe('one helper at a time', () => {
  it('starts the next once the one before has put the sensors back', async () => {
    watch('/bin/helper', { tap: vi.fn() }, 'gentle')();
    watch('/bin/helper', { tap: vi.fn() }, 'firm');
    expect(starts()).toEqual(['notch-taps gentle']);
    helpers[0]!.end();
    await new Promise((r) => setImmediate(r));
    expect(starts()).toEqual(['notch-taps gentle', 'notch-taps firm']);
  });

  it('stops one that will not end by itself', async () => {
    watch('/bin/helper', { tap: vi.fn() }, 'standard')();
    await vi.advanceTimersByTimeAsync(2000);
    expect(helpers[0]!.kill.mock.calls).toEqual([[], ['SIGKILL']]);
  });
});

describe('Calibrate', () => {
  it('tells each step and the sensitivity picked', async () => {
    const tell = vi.fn();
    calibrate('/bin/helper', tell);
    expect(starts()).toEqual(['notch-taps calibrate']);
    await says('{"event":"notchCalibration","step":"still"}');
    await says('{"event":"notchCalibration","step":"taps","done":1,"next":false}');
    await says('{"event":"notchCalibration","picked":"gentle"}');
    helpers[0]!.end();
    await later();
    expect(tell.mock.calls.map(([c]) => c)).toEqual([{ step: 'still' }, { step: 'taps', done: 1, next: false }, { picked: 'gentle' }]);
    expect(helpers).toHaveLength(1);
  });

  it('says so when the helper ends before a result, and nothing once it is closed', async () => {
    const tell = vi.fn();
    calibrate('/bin/helper', tell);
    helpers[0]!.end();
    await later();
    expect(tell.mock.calls).toEqual([[{ failed: 'sensors' }]]);
    calibrate('/bin/helper', tell)();
    helpers[1]!.end();
    await later();
    expect(tell).toHaveBeenCalledTimes(1);
  });
});
