// Planning's runs: when each routine runs on the days on screen, worked out from its cron as the computer runs it
// (croner, in the computer's own time zone: a cloud computer's clock can differ from this window's), shown in this
// window's days and clock. Each run is its own entry: what already ran comes from the computer's run history, what is
// still to come from the schedule; a routine that is switched off shows where it would run, once a day.
import { Cron } from 'croner';
import type { Routine, RoutineRun } from '@appubot/protocol';
import { timeValue } from './schedule';
import { cronOfSentence, onceAt, type ScheduleSentence } from './scheduleSentence';

/** what a run shows: still to come, a switched-off routine's place, or (from the history) going, done or failed */
export type RunStatus = 'scheduled' | 'paused' | 'running' | 'completed' | 'failed';

/** a kept run's state as the calendar shows it */
export function historyStatus(s: RoutineRun['status']): RunStatus {
  return s === 'running' ? 'running' : s === 'succeeded' || s === 'cancelled' ? 'completed' : 'failed';
}

export interface PlanRun {
  routine: Routine;
  at: number;
  status: RunStatus;
}

/** at most this many runs of one routine in a day (one every 5 minutes): more is never read */
export const DAY_CAP = 288;
/** the upcoming list's length */
export const UPCOMING = 6;
/** the upcoming list looks this far ahead */
const UPCOMING_DAYS = 45;
/** Weeks start on Monday. */
export const WEEK_START = 1;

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

/** the first of these days whose clock changes (its offset at its start differs from the next day's), if any */
export function clockChangeIn(days: readonly number[]): number | undefined {
  return days.find((d) => new Date(d).getTimezoneOffset() !== new Date(nextDay(d)).getTimezoneOffset());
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

export const localZone = (): string | undefined => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } };

/**
 * Whether two zones keep the same clock: one zone under two names (Asia/Calcutta, Asia/Kolkata), or two whose
 * offsets agree all through the coming year.
 */
export function sameZone(a: string, b: string, now = Date.now()): boolean {
  if (a === b) return true;
  for (let m = 0; m < 12; m += 3) {
    const at = now + m * 30 * 86_400_000;
    const x = zoneOffset(a, at), y = zoneOffset(b, at);
    if (x === null || y === null || x !== y) return false;
  }
  return true;
}

/** a routine came back without settings it was sent: the computer's AppuBot is older and dropped them */
export function droppedSettings(sent: Pick<Routine, 'once' | 'onLimit' | 'onMissed' | 'newThread'>, got: Routine): boolean {
  return (sent.once != null && got.once == null) || (!!sent.newThread && !got.newThread)
    || (sent.onLimit === 'skip' && got.onLimit !== 'skip') || (sent.onMissed === 'once' && got.onMissed !== 'once');
}

/**
 * A routine's schedule read in its own zone, else the computer's: `timeZone` absent or this window's own reads it here; another is
 * read at its offset of the time asked about (croner's `utcOffset`, far quicker than its own time zone lookup), so a
 * day a clock change falls on can be an hour out around that change. Null for a schedule it can't read.
 */
function cronsOf(r: Routine, computerZone: string | undefined): (at: number) => Cron | null {
  const timeZone = r.timeZone ?? computerZone;
  const here = localZone();
  const own = !timeZone || !here || sameZone(timeZone, here);
  const crons = new Map<number | 'local', Cron | null>();
  return (at) => {
    const offset = own ? 'local' : zoneOffset(timeZone!, at) ?? 'local';
    if (!crons.has(offset)) {
      try { crons.set(offset, new Cron(r.schedule.trim(), { paused: true, ...(offset === 'local' ? {} : { utcOffset: offset }) })); }
      catch { crons.set(offset, null); }
    }
    return crons.get(offset)!;
  };
}

/**
 * Each day's runs, in time order, for the days that start at `days` (the last entry is where the last day ends): an
 * on routine's every run from `now` on, a switched-off one's first place each day from `now` on. `perDay`: stop at this
 * many of a routine's runs in a day (a month of dots needs only the first).
 */
export function planDays(routines: readonly Routine[], days: readonly number[], o: { now: number; timeZone?: string; history?: readonly RoutineRun[]; perDay?: number }): Map<number, PlanRun[]> {
  const out = new Map<number, PlanRun[]>();
  // what already ran, on the day it ran (a routine since deleted is left out)
  if (o.history?.length) {
    const byId = new Map(routines.map((r) => [r.id, r]));
    for (const h of o.history) {
      const r = byId.get(h.routineId);
      if (!r || h.at < days[0]! || h.at >= days[days.length - 1]!) continue;
      const day = dayStart(h.at);
      const list = out.get(day) ?? [];
      list.push({ routine: r, at: h.at, status: historyStatus(h.status) });
      out.set(day, list);
    }
  }
  for (const r of routines) {
    // a one-off: its one time, still to come (once it ran it is in the history)
    if (r.once != null) {
      if (r.once < o.now || o.history?.some((h) => h.routineId === r.id && h.at >= r.once!) || r.once < days[0]! || r.once >= days[days.length - 1]!) continue;
      const day = dayStart(r.once);
      out.set(day, [...(out.get(day) ?? []), { routine: r, at: r.once, status: r.enabled ? 'scheduled' : 'paused' }]);
      continue;
    }
    const cronFor = cronsOf(r, o.timeZone);
    for (let i = 0; i + 1 < days.length; i++) {
      const start = Math.max(days[i]!, o.now);
      const end = days[i + 1]!;
      if (start >= end) continue;
      const cron = cronFor(days[i]! + (end - days[i]!) / 2);
      if (!cron) break;
      const list = out.get(days[i]!) ?? [];
      let at = cron.nextRun(new Date(start - 1));
      let n = 0;
      while (at && at.getTime() < end && n < (r.enabled ? Math.min(DAY_CAP, o.perDay ?? DAY_CAP) : 1)) {
        list.push({ routine: r, at: at.getTime(), status: r.enabled ? 'scheduled' : 'paused' });
        n++;
        at = cron.nextRun(at);
      }
      if (list.length) out.set(days[i]!, list);
    }
  }
  for (const list of out.values()) list.sort(byTime);
  return out;
}

const byTime = (a: PlanRun, b: PlanRun) => a.at - b.at || a.routine.name.localeCompare(b.routine.name);

/** The next `count` runs from now, of routines that are on. */
export function upcoming(routines: readonly Routine[], o: { now: number; timeZone?: string; count?: number }): PlanRun[] {
  const count = o.count ?? UPCOMING;
  const until = o.now + UPCOMING_DAYS * 86_400_000;
  const out: PlanRun[] = [];
  for (const r of routines) {
    if (!r.enabled) continue;
    if (r.once != null) {
      if (r.once >= o.now && r.once <= until) out.push({ routine: r, at: r.once, status: 'scheduled' });
      continue;
    }
    const cronFor = cronsOf(r, o.timeZone);
    let from = o.now;
    for (let n = 0; n < count; n++) {
      const at = cronFor(from)?.nextRun(new Date(from))?.getTime();
      if (!at || at > until) break;
      out.push({ routine: r, at, status: 'scheduled' });
      from = at;
    }
  }
  return out.sort(byTime).slice(0, count);
}

/** A day's runs by the hour they fall in, in order: [the hour's start, its runs]. */
export function byHour(runs: readonly PlanRun[]): [number, PlanRun[]][] {
  const out: [number, PlanRun[]][] = [];
  for (const r of runs) {
    const d = new Date(r.at);
    d.setMinutes(0, 0, 0);
    const h = d.getTime();
    const last = out[out.length - 1];
    if (last?.[0] === h) last[1].push(r);
    else out.push([h, [r]]);
  }
  return out;
}

/** The days a month shows: the whole weeks it touches (four to six), and where the last ends. */
export function monthDays(month: number, weekStart = WEEK_START): number[] {
  const first = new Date(month);
  first.setDate(1);
  first.setHours(0, 0, 0, 0);
  const back = (first.getDay() - weekStart + 7) % 7;
  const start = nextDay(first.getTime(), -back);
  const length = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((back + length) / 7);
  return Array.from({ length: weeks * 7 + 1 }, (_, i) => nextDay(start, i));
}

/** The days of the week `day` falls in, and where the last ends. */
export function weekDays(day: number, weekStart = WEEK_START): number[] {
  const d = new Date(dayStart(day));
  const start = nextDay(d.getTime(), -((d.getDay() - weekStart + 7) % 7));
  return Array.from({ length: 8 }, (_, i) => nextDay(start, i));
}

/** A day can take a new routine from today on (today until 23:00). */
export function canCreateOn(day: number, now: number): boolean {
  const today = dayStart(now);
  return day > today || (day === today && new Date(now).getHours() < 23);
}

/** The time a new routine starts at: the hour picked while it's still to come, else the next whole hour today, else 9:00. */
export function startTime(day: number, now: number, hour?: number): string {
  const today = dayStart(now);
  if (hour !== undefined) {
    const at = new Date(day);
    at.setHours(hour, 0, 0, 0);
    if (at.getTime() > now) return timeValue(hour, 0);
  }
  if (day === today) return timeValue(Math.min(23, new Date(now).getHours() + 1), 0);
  return timeValue(9, 0);
}

/** When a schedule being picked would first run, on this device's clock; null while it has a problem or never runs. */
export function firstRun(s: ScheduleSentence, now = Date.now()): number | null {
  const cron = cronOfSentence(s, now);
  if (!cron) return null;
  if (s.kind === 'once') return onceAt(s);
  try { return new Cron(cron, { paused: true }).nextRun(new Date(now))?.getTime() ?? null; }
  catch { return null; }
}
