import { describe, expect, it } from 'vitest';
import { MACHINE_ALERTS, type SystemLoad } from '@appubot/protocol';
import { freshAlertState, machineAlertsDue } from './machineAlerts';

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
