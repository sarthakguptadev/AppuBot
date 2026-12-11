/** The machine meter's readings: each one's share in use and its tone. No React here. */
import { MACHINE_ALERTS, type MachineAlerts, type SystemLoad } from '@appubot/protocol';

export type MachineTone = 'ok' | 'warn' | 'alert';

/** where a reading turns warning unless Settings › Storage says otherwise: the processor at 95%, memory at 90% */
export const CPU_WARN = MACHINE_ALERTS.cpu / 100;
export const MEMORY_WARN = MACHINE_ALERTS.memory / 100;

/** warning from its level, danger from the higher of 95% and that level plus 10; a level of 0 (alerts off): danger only */
export function machineTone(share: number, warn: number): MachineTone {
  if (share >= Math.max(0.95, warn > 0 ? warn + 0.1 : 0)) return 'alert';
  return warn > 0 && share >= warn ? 'warn' : 'ok';
}

export interface MachineReading { share: number; tone: MachineTone }

/** each reading and its tone at the computer's alert levels (`settings.storage.alerts`, percent) */
export function readings(load: SystemLoad, levels: MachineAlerts = MACHINE_ALERTS): { cpu: MachineReading; memory: MachineReading; disk?: MachineReading & { used: number; total: number } } {
  const memory = load.memory.used / load.memory.total;
  const disk = load.disk ? load.disk.used / load.disk.total : undefined;
  return {
    cpu: { share: load.cpu, tone: machineTone(load.cpu, levels.cpu / 100) },
    memory: { share: memory, tone: machineTone(memory, levels.memory / 100) },
    ...(load.disk && disk !== undefined ? { disk: { share: disk, tone: machineTone(disk, levels.disk / 100), ...load.disk } } : {}),
  };
}

/** "64%": whole percent, never 100% before it is full */
export const wholePercent = (share: number, locale?: string): string =>
  new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(share >= 1 ? 1 : Math.min(share, 0.99));
