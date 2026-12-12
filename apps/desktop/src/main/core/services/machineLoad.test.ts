import { describe, expect, it } from 'vitest';
import type { CpuInfo } from 'node:os';
import { busyShare, cpuTimes, vmStatUsed } from './machineLoad';

const cpu = (user: number, idle: number): CpuInfo => ({ model: 'x', speed: 1, times: { user, nice: 0, sys: 0, irq: 0, idle } });

describe('machine load', () => {
  it('takes the busy share between two reads of every core', () => {
    const a = cpuTimes([cpu(100, 900), cpu(100, 900)]);
    const b = cpuTimes([cpu(160, 940), cpu(120, 980)]);
    expect(busyShare(a, b)).toBeCloseTo(80 / 200);
    expect(busyShare(b, b)).toBe(0);
  });

  it('counts memory used on macOS as active, wired and compressed pages', () => {
    const out = [
      'Mach Virtual Memory Statistics: (page size of 16384 bytes)',
      'Pages free:                               12000.',
      'Pages active:                            300000.',
      'Pages inactive:                          290000.',
      'Pages wired down:                        150000.',
      'Pages occupied by compressor:             50000.',
    ].join('\n');
    expect(vmStatUsed(out)).toBe((300000 + 150000 + 50000) * 16384);
    expect(vmStatUsed('')).toBeUndefined();
  });
});
