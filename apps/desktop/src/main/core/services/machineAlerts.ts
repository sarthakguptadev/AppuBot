/**
 * Machine alerts: once a minute this computer's processor, memory and data disk are read (services/machineLoad.ts)
 * against the levels in Settings › Notifications (`settings.storage.alerts`, percent, 0: off). One past its level for long
 * enough raises one notification, which opens them; it can raise another only after falling back under the level.
 */
import { machineAlertText, type MachinePart, type WhoseComputer } from '@appubot/chat-core';
import { MACHINE_ALERTS, type MachineAlerts } from '@appubot/protocol';
import type { CoreCtx } from '../context';
import { publicDoor, relayReached } from '../mode';
import type { MeasuredLoad } from './machineLoad';

const CHECK_MS = 60_000;
/** reads in a row past the level before it counts: the processor jumps about, memory less, a disk hardly */
const READS_OVER: Record<MachinePart, number> = { cpu: 5, memory: 3, disk: 1 };
/** points under its level a part must fall to before it can alert again */
const REARM_POINTS = 5;

export interface MachineAlertState { over: Record<MachinePart, number>; sent: Set<MachinePart> }

export const freshAlertState = (): MachineAlertState => ({ over: { cpu: 0, memory: 0, disk: 0 }, sent: new Set() });

function shareOf(load: MeasuredLoad, part: MachinePart): number | undefined {
  if (part === 'cpu') return load.cpu;
  if (part === 'memory') return load.memory && load.memory.used / load.memory.total;
  return load.disk ? load.disk.used / load.disk.total : undefined;
}

/** the parts that should alert now, as whole percents; `state` carries the counts from one read to the next (a part that couldn't be read keeps its own) */
export function machineAlertsDue(load: MeasuredLoad, levels: MachineAlerts, state: MachineAlertState): { part: MachinePart; percent: number }[] {
  const due: { part: MachinePart; percent: number }[] = [];
  for (const part of ['cpu', 'memory', 'disk'] as const) {
    const level = levels[part];
    const share = shareOf(load, part);
    if (!level) { state.over[part] = 0; state.sent.delete(part); continue; }
    if (share === undefined) continue;
    const percent = Math.min(100, Math.round(share * 100));
    if (share * 100 >= level) {
      state.over[part] += 1;
      if (state.over[part] >= READS_OVER[part] && !state.sent.has(part)) { state.sent.add(part); due.push({ part, percent }); }
    } else {
      state.over[part] = 0;
      if (share * 100 < level - REARM_POINTS) state.sent.delete(part);
    }
  }
  return due;
}

export class MachineAlertsService {
  private timer?: ReturnType<typeof setInterval>;
  private state = freshAlertState();

  constructor(private ctx: CoreCtx) {}

  start(): void {
    this.timer = setInterval(() => { void this.check().catch((e) => this.ctx.log.warn('machine alerts: read failed', String(e))); }, CHECK_MS);
    this.timer.unref?.();
  }

  stop(): void { clearInterval(this.timer); }

  async check(): Promise<void> {
    const levels = this.ctx.s.settings.get().storage.alerts ?? MACHINE_ALERTS;
    if (!levels.cpu && !levels.memory && !levels.disk) { this.state = freshAlertState(); return; }
    const load = await this.ctx.s.machineLoad.measure('alerts');
    // the window of another computer words it again by `machine`, with the name the person knows this one by
    const { deps } = this.ctx;
    const whose: WhoseComputer = relayReached(deps) ? { name: deps.hostName } : publicDoor(deps) ? 'cloud' : 'here';
    for (const a of machineAlertsDue(load, levels, this.state)) {
      this.ctx.s.notifications.notify({ ...machineAlertText(a.part, a.percent, whose), level: 'warning', settings: 'notifications', machine: a });
    }
  }
}
