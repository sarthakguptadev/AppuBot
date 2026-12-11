/**
 * How busy this computer is, for the Usage page's machine meter: the processor's busy share since the last read, the
 * memory in use and the disk AppuBot's data is on. macOS counts memory as Activity Monitor's "Memory Used" (app
 * memory, wired and compressed, from vm_stat), since its free pages alone leave out what the system can reclaim.
 */
import { execFile } from 'node:child_process';
import { statfs } from 'node:fs/promises';
import { cpus, freemem, platform, totalmem } from 'node:os';
import type { SystemLoad } from '@appubot/protocol';

interface CpuTimes { busy: number; total: number }

export function cpuTimes(list = cpus()): CpuTimes {
  let busy = 0, total = 0;
  for (const c of list) {
    const t = c.times;
    const all = t.user + t.nice + t.sys + t.irq + t.idle;
    total += all;
    busy += all - t.idle;
  }
  return { busy, total };
}

/** the busy share between two reads (0 when no time passed) */
export function busyShare(a: CpuTimes, b: CpuTimes): number {
  const total = b.total - a.total;
  return total > 0 ? Math.min(1, Math.max(0, (b.busy - a.busy) / total)) : 0;
}

/** memory in use from vm_stat's output: active, wired and compressor-held pages */
export function vmStatUsed(out: string): number | undefined {
  const size = Number(/page size of (\d+) bytes/.exec(out)?.[1]);
  const pages = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(out)?.[1] ?? NaN);
  const used = pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor');
  return Number.isFinite(size) && Number.isFinite(used) ? used * size : undefined;
}

const vmStat = (): Promise<string> =>
  new Promise((resolve) => execFile('/usr/bin/vm_stat', { timeout: 2000 }, (err, out) => resolve(err ? '' : String(out))));

const SAMPLE_MS = 250;

/** who reads: the Usage page's meter (every few seconds while open) or the alerts (once a minute), each with its own span */
export type LoadReader = 'meter' | 'alerts';

export class MachineLoad {
  private last = new Map<LoadReader, CpuTimes>();

  constructor(private dataDir: string) {}

  async read(reader: LoadReader = 'meter'): Promise<SystemLoad> {
    let prev = this.last.get(reader);
    if (!prev) {
      prev = cpuTimes();
      await new Promise((r) => setTimeout(r, SAMPLE_MS));
    }
    const now = cpuTimes();
    this.last.set(reader, now);
    const total = totalmem();
    const mac = platform() === 'darwin' ? vmStatUsed(await vmStat()) : undefined;
    const used = Math.min(total, mac ?? total - freemem());
    const disk = await statfs(this.dataDir).then((s) => ({ total: s.blocks * s.bsize, free: s.bavail * s.bsize })).catch(() => null);
    return {
      cpu: busyShare(prev, now),
      cores: Math.max(1, cpus().length),
      memory: { used, total },
      ...(disk && disk.total > 0 ? { disk: { used: Math.max(0, disk.total - disk.free), total: disk.total } } : {}),
    };
  }
}
