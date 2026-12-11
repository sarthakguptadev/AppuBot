/** The machine meter's readings: each one's share in use and its tone. No React here. */
import type { SystemLoad } from '@appubot/protocol';

export type MachineTone = 'ok' | 'warn' | 'alert';

/** where a reading turns warning: the processor at 95%, memory at 90% */
export const CPU_WARN = 0.95;
export const MEMORY_WARN = 0.9;

/** warning from its level, danger from the higher of 95% and that level plus 10 */
export function machineTone(share: number, warn: number): MachineTone {
  if (share >= Math.max(0.95, warn + 0.1)) return 'alert';
  return share >= warn ? 'warn' : 'ok';
}

export interface MachineReading { share: number; tone: MachineTone }

export function readings(load: SystemLoad): { cpu: MachineReading; memory: MachineReading; disk?: MachineReading & { used: number; total: number } } {
  const memory = load.memory.used / load.memory.total;
  const disk = load.disk ? load.disk.used / load.disk.total : undefined;
  return {
    cpu: { share: load.cpu, tone: machineTone(load.cpu, CPU_WARN) },
    memory: { share: memory, tone: machineTone(memory, MEMORY_WARN) },
    ...(load.disk && disk !== undefined ? { disk: { share: disk, tone: machineTone(disk, MEMORY_WARN), ...load.disk } } : {}),
  };
}

/** "64%": whole percent, never 100% before it is full */
export const wholePercent = (share: number, locale?: string): string =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share >= 1 ? 1 : Math.min(share, 0.99));
