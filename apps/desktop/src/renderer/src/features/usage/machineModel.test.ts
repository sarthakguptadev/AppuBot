import { describe, expect, it } from 'vitest';
import { CPU_WARN, MEMORY_WARN, machineTone, readings, wholePercent } from './machineModel';

describe('machine meter', () => {
  it('warns at its level and alerts at the higher of 95% and the level plus 10', () => {
    expect(machineTone(0.94, CPU_WARN)).toBe('ok');
    expect(machineTone(0.95, CPU_WARN)).toBe('warn');
    expect(machineTone(1, CPU_WARN)).toBe('warn');
    expect(machineTone(0.89, MEMORY_WARN)).toBe('ok');
    expect(machineTone(0.9, MEMORY_WARN)).toBe('warn');
    expect(machineTone(1, MEMORY_WARN)).toBe('alert');
    expect(machineTone(0.95, 0.5)).toBe('alert');
  });

  it('reads the shares of processor, memory and disk', () => {
    const r = readings({ cpu: 0.2, cores: 8, memory: { used: 12, total: 16 }, disk: { used: 450, total: 500 } });
    expect(r.cpu).toEqual({ share: 0.2, tone: 'ok' });
    expect(r.memory).toEqual({ share: 0.75, tone: 'ok' });
    expect(r.disk).toMatchObject({ share: 0.9, tone: 'warn', used: 450, total: 500 });
    expect(readings({ cpu: 0, cores: 1, memory: { used: 1, total: 2 } }).disk).toBeUndefined();
  });

  it('colours each reading at the computer’s own levels, danger only when a level is off', () => {
    const r = readings({ cpu: 0.85, cores: 4, memory: { used: 92, total: 100 }, disk: { used: 97, total: 100 } }, { cpu: 80, memory: 0, disk: 0 });
    expect(r.cpu.tone).toBe('warn');
    expect(r.memory.tone).toBe('ok');
    expect(r.disk?.tone).toBe('alert');
  });

  it('shows whole percents and says 100% only when full', () => {
    expect(wholePercent(0.644, 'en-US')).toBe('64%');
    expect(wholePercent(0.998, 'en-US')).toBe('99%');
    expect(wholePercent(1, 'en-US')).toBe('100%');
  });
});
