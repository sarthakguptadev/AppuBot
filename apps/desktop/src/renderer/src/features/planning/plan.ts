// Planning's runs: when each routine runs on the days on screen, worked out from its cron as the computer runs it
// (croner, in the computer's own time zone: a cloud computer's clock can differ from this window's), shown in this
// window's days and clock. Only what is still to come: a run whose time has passed is not planned any more. A routine
// that runs more than `MANY` times a day is one item for the day (its first and last run), never dozens.
import { Cron } from 'croner';
import type { Routine } from '@appubot/protocol';

/** more runs than this in a day are one item for the day */
export const MANY = 4;

export interface PlanItem {
  routine: Routine;
  /** its runs that day (the first `MANY`), times */
  runs: number[];
  /** it runs more often than that: `runs` holds the first ones and `last` the day's last */
  frequent: boolean;
  last: number;
}

/** midnight of a time's day, here */
export function dayStart(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** the day after `day` (a day isn't always 24 hours: daylight saving) */
export function nextDay(day: number, by = 1): number {
  const d = new Date(day);
  d.setDate(d.getDate() + by);
  return d.getTime();
}

/** A zone's offset from UTC at a time, in minutes east (Asia/Kolkata: 330); null for a zone this engine doesn't know. */
export function zoneOffset(timeZone: string, at: number): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(new Date(at));
    const v = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((p) => p.type === type)?.value ?? 0);
    const wall = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'), v('second'));
    return Math.round((wall - Math.floor(at / 1000) * 1000) / 60_000);
  } catch {
    return null;
  }
}

const localZone = (): string | undefined => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

/**
 * Each day's plan, for the days that start at `days` (the last entry is where the last day ends). `timeZone`: the
 * computer's (`SystemInfo.timeZone`); absent or this window's own, the schedule is read in this window's zone. Another
 * zone is read at its offset of each day (croner's `utcOffset`, far quicker than its own time zone lookup), so a day a
 * clock change falls on can be an hour out around that change.
 */
export function planDays(routines: readonly Routine[], days: readonly number[], o: { now: number; timeZone?: string }): Map<number, PlanItem[]> {
  const out = new Map<number, PlanItem[]>();
  const own = !o.timeZone || o.timeZone === localZone();
  for (const r of routines) {
    if (!r.enabled) continue;
    const crons = new Map<number | 'local', Cron | null>();
    const cronFor = (at: number): Cron | null => {
      const offset = own ? 'local' : zoneOffset(o.timeZone!, at) ?? 'local';
      if (!crons.has(offset)) {
        try { crons.set(offset, new Cron(r.schedule.trim(), { paused: true, ...(offset === 'local' ? {} : { utcOffset: offset }) })); }
        catch { crons.set(offset, null); }
      }
      return crons.get(offset)!;
    };
    for (let i = 0; i + 1 < days.length; i++) {
      const start = Math.max(days[i]!, o.now);
      const end = days[i + 1]!;
      if (start >= end) continue;
      const cron = cronFor(days[i]! + (end - days[i]!) / 2);
      if (!cron) break;
      const runs: number[] = [];
      let at = cron.nextRun(new Date(start - 1));
      while (at && at.getTime() < end && runs.length <= MANY) {
        runs.push(at.getTime());
        at = cron.nextRun(at);
      }
      if (!runs.length) continue;
      const frequent = runs.length > MANY;
      const last = frequent ? cron.previousRuns(1, new Date(end))[0]?.getTime() ?? runs[MANY]! : runs[runs.length - 1]!;
      const list = out.get(days[i]!) ?? [];
      list.push({ routine: r, runs: runs.slice(0, MANY), frequent, last });
      out.set(days[i]!, list);
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.runs[0]! - b.runs[0]! || a.routine.name.localeCompare(b.routine.name));
  return out;
}

/** The days a month shows: whole weeks from the one its 1st falls in, six of them (the grid never changes height). */
export function monthDays(month: number, weekStart: number): number[] {
  const first = new Date(month);
  first.setDate(1);
  first.setHours(0, 0, 0, 0);
  const back = (first.getDay() - weekStart + 7) % 7;
  const start = nextDay(first.getTime(), -back);
  return Array.from({ length: 43 }, (_, i) => nextDay(start, i));
}

/** The days of the week `day` falls in, and where the last ends. */
export function weekDays(day: number, weekStart: number): number[] {
  const d = new Date(dayStart(day));
  const start = nextDay(d.getTime(), -((d.getDay() - weekStart + 7) % 7));
  return Array.from({ length: 8 }, (_, i) => nextDay(start, i));
}
