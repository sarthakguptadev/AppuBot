/**
 * The computer's processor, memory and disk right now (`system.stats`, the Usage page). The processor's share is
 * what all cores did between this sample and the last one (a short wait when there is none yet).
 */
import { statfs } from 'node:fs/promises';
import { arch, cpus, freemem, hostname, loadavg, platform, release, totalmem, uptime } from 'node:os';
import type { SystemStats } from '@appubot/protocol';

type Sample = { busy: number; total: number; at: number };

function sample(): Sample {
  let busy = 0;
  let total = 0;
  for (const c of cpus()) {
    const t = c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    total += t;
    busy += t - c.times.idle;
  }
  return { busy, total, at: Date.now() };
}

let last: Sample | undefined;

export async function cpuPercent(): Promise<number> {
  if (!last || Date.now() - last.at > 60_000) {
    last = sample();
    await new Promise((r) => setTimeout(r, 250));
  }
  const now = sample();
  const total = now.total - last.total;
  const pct = total > 0 ? ((now.busy - last.busy) / total) * 100 : 0;
  last = now;
  return Math.round(Math.max(0, Math.min(100, pct)) * 10) / 10;
}

export async function systemStats(o: { dataDir: string; hostName: string; busy: number }): Promise<SystemStats> {
  const disk = await statfs(o.dataDir).then((d) => ({ total: d.blocks * d.bsize, used: (d.blocks - d.bavail) * d.bsize }), () => ({ total: 0, used: 0 }));
  const cores = cpus();
  return {
    hostName: o.hostName || hostname(), platform: platform(), arch: arch(), osRelease: release(),
    cpuModel: cores[0]?.model.trim() ?? '', cores: cores.length,
    cpuPct: await cpuPercent(),
    load: platform() === 'win32' ? [] : loadavg().map((n) => Math.round(n * 100) / 100),
    memTotal: totalmem(), memUsed: totalmem() - freemem(),
    diskTotal: disk.total, diskUsed: disk.used,
    uptimeSec: Math.round(uptime()),
    appMem: process.memoryUsage.rss(), appUptimeSec: Math.round(process.uptime()),
    busy: o.busy,
  };
}
