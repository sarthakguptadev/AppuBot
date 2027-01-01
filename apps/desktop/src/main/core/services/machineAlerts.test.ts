import { afterEach, describe, expect, it, vi } from 'vitest';
import { MACHINE_ALERTS, type SystemLoad } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { MachineAlertsService, freshAlertState, machineAlertsDue } from './machineAlerts';
import { MachineLoad } from './machineLoad';

const GB = 1024 ** 3;
/** the system this runs on, as the tests say: its name, its memory, its disk (91% full), and what vm_stat answers (null: it fails) */
const sys = vi.hoisted(() => ({ platform: 'linux', total: 0, free: 0, vmStat: null as string | null }));
vi.mock('node:os', async (orig) => ({ ...(await orig<typeof import('node:os')>()), platform: () => sys.platform, totalmem: () => sys.total, freemem: () => sys.free }));
vi.mock('node:fs/promises', async (orig) => ({ ...(await orig<typeof import('node:fs/promises')>()), statfs: () => Promise.resolve({ blocks: 100, bavail: 9, bsize: GB }) }));
vi.mock('node:child_process', async (orig) => ({
  ...(await orig<typeof import('node:child_process')>()),
  execFile: (_file: string, _opts: unknown, done: (err: Error | null, out: string) => void) => { done(sys.vmStat === null ? new Error('timed out') : null, sys.vmStat ?? ''); },
}));

const load = (cpu: number, memory: number, disk?: number): SystemLoad => ({
  cpu, cores: 8, memory: { used: memory * 100, total: 100 }, ...(disk !== undefined ? { disk: { used: disk * 100, total: 100 } } : {}),
});

describe('machineAlertsDue', () => {
  it('raises a full disk at once, once, until it falls well under its level', () => {
    const s = freshAlertState();
    expect(machineAlertsDue(load(0.1, 0.5, 0.92), MACHINE_ALERTS, s)).toEqual([{ part: 'disk', percent: 92 }]);
    expect(machineAlertsDue(load(0.1, 0.5, 0.93), MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(load(0.1, 0.5, 0.88), MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(load(0.1, 0.5, 0.91), MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(load(0.1, 0.5, 0.84), MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(load(0.1, 0.5, 0.91), MACHINE_ALERTS, s)).toEqual([{ part: 'disk', percent: 91 }]);
  });

  it('needs a busy processor for five reads in a row and full memory for three', () => {
    const s = freshAlertState();
    const busy = load(0.97, 0.95);
    expect(machineAlertsDue(busy, MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(busy, MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(busy, MACHINE_ALERTS, s)).toEqual([{ part: 'memory', percent: 95 }]);
    expect(machineAlertsDue(load(0.5, 0.95), MACHINE_ALERTS, s)).toEqual([]);
    for (let i = 0; i < 4; i++) expect(machineAlertsDue(busy, MACHINE_ALERTS, s)).toEqual([]);
    expect(machineAlertsDue(busy, MACHINE_ALERTS, s)).toEqual([{ part: 'cpu', percent: 97 }]);
  });

  it('stays quiet for a part whose level is off, and for a disk it could not read', () => {
    const s = freshAlertState();
    expect(machineAlertsDue(load(0.1, 0.5, 0.99), { ...MACHINE_ALERTS, disk: 0 }, s)).toEqual([]);
    expect(machineAlertsDue(load(0.1, 0.5), MACHINE_ALERTS, s)).toEqual([]);
  });
});

describe('the warnings', () => {
  const levels = { cpu: 0, memory: 90, disk: 0 };
  const vmStatOf = (gb: number) => `Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages active: ${Math.round((gb * GB) / 16384)}.\nPages wired down: 0.\nPages occupied by compressor: 0.\n`;
  const service = (alerts: typeof levels, deps: object = {}) => {
    const said: { title: string; body?: string; machine?: object }[] = [];
    const ctx = {
      deps, log: { warn: () => undefined },
      s: { settings: { get: () => ({ storage: { alerts } }) }, machineLoad: new MachineLoad('/'), notifications: { notify: (n: { title: string; body?: string; machine?: object }) => { said.push({ title: n.title, body: n.body, machine: n.machine }); } } },
    } as unknown as CoreCtx;
    return { service: new MachineAlertsService(ctx), said };
  };
  const checks = async (s: MachineAlertsService, n: number) => { for (let i = 0; i < n; i++) await s.check(); };
  afterEach(() => { Object.assign(sys, { platform: 'linux', total: 0, free: 0, vmStat: null }); });

  it('say it is this computer’s, what helps and where to turn them off', async () => {
    Object.assign(sys, { total: 100 * GB, free: 3 * GB });
    const a = service(levels);
    await checks(a.service, 3);
    expect(a.said).toEqual([{ title: 'This computer’s memory (RAM) is 97% full', body: 'Close apps you don’t need here. You can turn this warning off in Settings › Notifications.', machine: { part: 'memory', percent: 97 } }]);
    const d = service({ cpu: 0, memory: 0, disk: 90 });
    await checks(d.service, 1);
    expect(d.said).toEqual([{ title: 'This computer’s disk is 91% full', body: 'Free up some space here. You can turn this warning off in Settings › Notifications.', machine: { part: 'disk', percent: 91 } }]);
  });

  it('on a cloud computer or a server, shown in a window elsewhere, name that computer', async () => {
    Object.assign(sys, { total: 100 * GB, free: 3 * GB });
    const body = 'Ask a bot there to close what it doesn’t need. You can turn this warning off in Settings › Notifications.';
    const cloud = service(levels, { cloud: {}, hostName: 'Sam’s Cloud Computer' });
    await checks(cloud.service, 3);
    expect(cloud.said).toEqual([{ title: 'Your cloud computer’s memory (RAM) is 97% full', body, machine: { part: 'memory', percent: 97 } }]);
    const server = service(levels, { cloud: { host: 'self' }, hostName: 'Attic server' });
    await checks(server.service, 3);
    expect(server.said).toEqual([{ title: 'Attic server: memory (RAM) 97% full', body, machine: { part: 'memory', percent: 97 } }]);
  });

  it('on a Mac, never come from its free memory alone: a reading vm_stat didn’t give is left out', async () => {
    // healthy, its free pages nearly all in use as caches
    Object.assign(sys, { platform: 'darwin', total: 16 * GB, free: 0.1 * GB });
    const a = service(levels);
    await checks(a.service, 10);
    expect(a.said).toEqual([]);
    // the meter still shows a figure
    expect((await new MachineLoad('/').read()).memory.used).toBeCloseTo(15.9 * GB, -3);
    // really full: said once, though some readings in between fail
    sys.vmStat = vmStatOf(15.5);
    await checks(a.service, 2);
    sys.vmStat = null;
    await checks(a.service, 2);
    expect(a.said).toEqual([]);
    sys.vmStat = vmStatOf(15.5);
    await checks(a.service, 1);
    sys.vmStat = null;
    await checks(a.service, 2);
    sys.vmStat = vmStatOf(15.5);
    await checks(a.service, 5);
    expect(a.said).toHaveLength(1);
  });
});
