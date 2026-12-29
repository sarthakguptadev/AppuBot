// A routine's schedule as one sentence (Weekly on Sat at 4:00 PM): its kind, and the parts that kind reads, kept as the
// person switches kinds. Every repeating kind is a cron the computer runs; one this can't read back stays Custom. Once
// is a date and a time (the routine's `once`).
import { parseTimeValue, timeValue } from './schedule';

export type SchedKind = 'once' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
export const SCHED_KINDS: SchedKind[] = ['once', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'custom'];

/** Monday first, as a week reads (cron numbers Sunday 0) */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
export const WEEKDAYS = [1, 2, 3, 4, 5];
/** how many hours apart an hourly routine can run */
export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];
export const CRON_MAX = 255;

export interface HoursWindow { start: string; end: string }

export interface ScheduleSentence {
  kind: SchedKind;
  /** HH:MM, for once, daily, weekly, monthly and yearly */
  time: string;
  /** once: YYYY-MM-DD */
  date: string;
  /**
   * hourly: every `every` hours, inside a window of the day (HH:MM to HH:MM, past midnight when it ends before it
   * starts; its start's minute is the minute it runs at), or all day (null) at `minute` past the hour
   */
  minute: number;
  every: number;
  window: HoursWindow | null;
  /** daily and hourly: the days it runs (all seven = every day) */
  days: number[];
  /** weekly */
  weekday: number;
  /** monthly and yearly: the day of the month; yearly: the month, 1-12 */
  day: number;
  month: number;
  cron: string;
}

/** a day as YYYY-MM-DD, here */
export const dateValue = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export const DEFAULT_SENTENCE: ScheduleSentence = { kind: 'daily', time: '09:00', date: dateValue(Date.now()), minute: 0, every: 1, window: { start: '09:00', end: '18:00' }, days: [...WEEKDAYS], weekday: 1, day: 1, month: 1, cron: '0 9 * * 1-5' };

const num = (s: string, min: number, max: number): number | null => (/^\d+$/.test(s) && Number(s) >= min && Number(s) <= max ? Number(s) : null);

/** a cron day-of-week field as days (0 = Sunday), or null when it isn't a plain list */
function daysOf(field: string): number[] | null {
  if (field === '*') return [...WEEK];
  const out = new Set<number>();
  for (const part of field.split(',')) {
    const r = /^(\d)-(\d)$/.exec(part);
    if (r) {
      const a = Number(r[1]), b = Number(r[2]);
      if (b < a || b > 7) return null;
      for (let d = a; d <= b; d++) out.add(d % 7);
    } else {
      const d = num(part, 0, 7);
      if (d === null) return null;
      out.add(d % 7);
    }
  }
  return out.size ? [...out] : null;
}

function dayField(days: number[]): string {
  const set = [...new Set(days)].sort((a, b) => a - b);
  if (set.length === 7) return '*';
  if (set.join() === '1,2,3,4,5') return '1-5';
  return set.join(',');
}

/** the days in a month (February counts 29: a date that exists in some years exists) */
export const daysIn = (month: number): number => new Date(2024, month, 0).getDate();

/** A cron read back as a sentence; a shape this can't show is Custom, with its cron kept. */
export function sentenceFrom(cron: string): ScheduleSentence {
  const base: ScheduleSentence = { ...DEFAULT_SENTENCE, cron: cron.trim() };
  const custom: ScheduleSentence = { ...base, kind: 'custom' };
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return custom;
  const [mi, ho, dom, mon, dow] = f as [string, string, string, string, string];
  const minute = num(mi, 0, 59);
  if (minute === null) return custom;
  const hour = num(ho, 0, 23);
  if (hour === null) {
    // hourly: * or */N all day; A-B or A-B/N inside a window; A-23/N,C-D/N a window past midnight
    const days = daysOf(dow);
    const parts = ho.split(',').map((p) => /^(?:\*|(\d{1,2})-(\d{1,2}))(?:\/(\d{1,2}))?$/.exec(p));
    if (dom !== '*' || mon !== '*' || !days || parts.some((p) => !p) || parts.length > 2) return custom;
    const [a, b] = parts as RegExpExecArray[];
    const every = a![3] === undefined ? 1 : Number(a![3]);
    if (!HOUR_STEPS.includes(every) || (b && (b[3] === undefined ? 1 : Number(b[3])) !== every)) return custom;
    if (a![1] === undefined) return b ? custom : { ...base, kind: 'hourly', minute, every, window: null, days };
    const first = num(a![1]!, 0, 23), last = num(a![2]!, 0, 23);
    if (first === null || last === null || last < first) return custom;
    if (!b) return { ...base, kind: 'hourly', minute, every, window: { start: timeValue(first, minute), end: timeValue(last, minute) }, days };
    const morning = b[1] === undefined ? null : num(b[1], 0, 23), end = b[2] === undefined ? null : num(b[2], 0, 23);
    if (last !== 23 || morning !== first % every || end === null || end < morning || end >= first) return custom;
    return { ...base, kind: 'hourly', minute, every, window: { start: timeValue(first, minute), end: timeValue(end, minute) }, days };
  }
  const time = timeValue(hour, minute);
  if (dom === '*' && mon === '*') {
    const days = daysOf(dow);
    if (!days) return custom;
    return days.length === 1 ? { ...base, kind: 'weekly', time, weekday: days[0]! } : { ...base, kind: 'daily', time, days };
  }
  if (dow !== '*') return custom;
  const day = num(dom, 1, 31);
  if (day === null) return custom;
  if (mon === '*') return { ...base, kind: 'monthly', time, day };
  const month = num(mon, 1, 12);
  return month === null ? custom : { ...base, kind: 'yearly', time, day, month };
}

/** A routine's schedule as a sentence: a one-off's date and time, else its cron read back. */
export function sentenceOf(r: { schedule: string; once?: number | null }): ScheduleSentence {
  if (r.once == null) return sentenceFrom(r.schedule);
  const d = new Date(r.once);
  return { ...DEFAULT_SENTENCE, kind: 'once', date: dateValue(r.once), time: timeValue(d.getHours(), d.getMinutes()), cron: r.schedule };
}

/** a one-off's time, here (null for a date that doesn't exist) */
export function onceAt(s: Pick<ScheduleSentence, 'date' | 'time'>): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.date);
  const t = parseTimeValue(s.time);
  if (!m || !t) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), t.hour, t.minute);
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d.getTime() : null;
}

export type SchedProblem = 'pickDay' | 'noDate' | 'past' | 'cronMissing' | 'cronLong' | 'cronBad';

/** what keeps a sentence from being a schedule, if anything */
export function problemOf(s: ScheduleSentence, now = Date.now()): SchedProblem | null {
  if (s.kind === 'once') {
    const at = onceAt(s);
    return at === null ? 'noDate' : at <= now ? 'past' : null;
  }
  if (s.kind === 'custom') {
    const c = s.cron.trim();
    if (!c) return 'cronMissing';
    if (c.length > CRON_MAX) return 'cronLong';
    const f = c.split(/\s+/);
    return (f.length === 5 || f.length === 6) && f.every((x) => /^[\d*/,\-A-Za-z?LW#]+$/.test(x)) ? null : 'cronBad';
  }
  if ((s.kind === 'daily' || s.kind === 'hourly') && !s.days.length) return 'pickDay';
  if (s.kind === 'yearly' && s.day > daysIn(s.month)) return 'noDate';
  return null;
}

/** a line worth knowing about a schedule that works: a monthly day some months lack, or the fields of a cron */
export function hintOf(s: ScheduleSentence): 'monthSkips' | 'leapDay' | 'cronFields' | null {
  if (s.kind === 'monthly' && s.day > 28) return 'monthSkips';
  if (s.kind === 'yearly' && s.month === 2 && s.day === 29) return 'leapDay';
  if (s.kind === 'custom') return 'cronFields';
  return null;
}

const minutesOf = (v: string) => { const t = parseTimeValue(v) ?? { hour: 0, minute: 0 }; return t.hour * 60 + t.minute; };
/** a window's end in minutes from its start's midnight: the next day's when it ends before it starts */
const windowEnd = (w: HoursWindow) => { const end = minutesOf(w.end); return end < minutesOf(w.start) ? end + 1440 : end; };

/** the minute past the hour an hourly sentence runs at: its window's start's, else its own */
export const hourlyMinute = (s: Pick<ScheduleSentence, 'window' | 'minute'>): number => (s.window ? minutesOf(s.window.start) % 60 : s.minute);

/** how many times a day an hourly sentence runs */
export function runsPerDay(s: Pick<ScheduleSentence, 'window' | 'every'>): number {
  const step = Math.max(1, s.every) * 60;
  return s.window ? Math.floor((windowEnd(s.window) - minutesOf(s.window.start)) / step) + 1 : Math.floor(1439 / step) + 1;
}

/**
 * An hourly sentence as cron: every `every` hours all day, or from its window's first hour to the last whole step
 * before its end. A window past midnight is two ranges, the morning one keeping the same step (every step divides 24).
 */
function hourlyCron(s: ScheduleSentence): string {
  const minute = hourlyMinute(s);
  const step = s.every > 1 ? `/${s.every}` : '';
  let hours = `*${step}`;
  if (s.window) {
    const first = Math.floor(minutesOf(s.window.start) / 60);
    const last = Math.max(first, Math.floor((windowEnd(s.window) - minute) / 60));
    const morning = first % s.every;
    if (last < 24) hours = `${first}-${last}${step}`;
    else if (morning > last - 24) hours = `${first}-23${step}`;
    else hours = `${first}-23${step},${morning}-${last - 24}${step}`;
  }
  return `${minute} ${hours} * * ${dayField(s.days)}`;
}

/** The cron for a sentence (a one-off's: its minute on its day), or null while it has a problem. */
export function cronOfSentence(s: ScheduleSentence, now = Date.now()): string | null {
  if (problemOf(s, now)) return null;
  if (s.kind === 'custom') return s.cron.trim();
  if (s.kind === 'once') { const d = new Date(onceAt(s)!); return `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`; }
  if (s.kind === 'hourly') return hourlyCron(s);
  const t = parseTimeValue(s.time) ?? { hour: 9, minute: 0 };
  switch (s.kind) {
    case 'daily': return `${t.minute} ${t.hour} * * ${dayField(s.days)}`;
    case 'weekly': return `${t.minute} ${t.hour} * * ${s.weekday}`;
    case 'monthly': return `${t.minute} ${t.hour} ${s.day} * *`;
    case 'yearly': return `${t.minute} ${t.hour} ${s.day} ${s.month} *`;
  }
}

/**
 * What a routine is sent: its cron and, for a one-off, its time. `was`: the routine as it was, whose one-off is
 * cleared (null) when it now repeats. Null while the sentence has a problem.
 */
export function scheduleFields(s: ScheduleSentence, was?: { once?: number | null }, now = Date.now()): { schedule: string; once?: number | null } | null {
  const schedule = cronOfSentence(s, now);
  if (!schedule) return null;
  if (s.kind === 'once') return { schedule, once: onceAt(s)! };
  return was?.once != null ? { schedule, once: null } : { schedule };
}

/** the window an hourly routine starts with */
export const DEFAULT_WINDOW: HoursWindow = { start: '09:00', end: '18:00' };
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

/**
 * Switching kind keeps what carries over and fills the rest from today: the time so far (a one-off today, or tomorrow
 * once that time has passed); the days so far (a weekly routine's one day), else every day; a monthly or yearly day.
 * Custom starts from the cron so far.
 */
export function switchKind(s: ScheduleSentence, kind: SchedKind, now = Date.now()): ScheduleSentence {
  if (kind === s.kind) return s;
  const today = new Date(now);
  const days = s.kind === 'daily' || s.kind === 'hourly' ? [...s.days].sort((a, b) => a - b) : s.kind === 'weekly' ? [s.weekday] : null;
  switch (kind) {
    case 'once': {
      const t = parseTimeValue(s.time) ?? { hour: 9, minute: 0 };
      const passed = t.hour * 60 + t.minute <= today.getHours() * 60 + today.getMinutes();
      return { ...s, kind, date: dateValue(passed ? new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime() : now) };
    }
    case 'hourly': return { ...s, kind, every: 1, days: days ?? [...EVERY_DAY], window: { ...DEFAULT_WINDOW } };
    case 'daily': return { ...s, kind, days: days ?? [...EVERY_DAY] };
    case 'weekly': return { ...s, kind, weekday: days?.[0] ?? today.getDay() };
    case 'monthly': return { ...s, kind, day: s.kind === 'yearly' ? s.day : today.getDate() };
    case 'yearly': {
      const month = today.getMonth() + 1;
      return { ...s, kind, month, day: s.kind === 'monthly' ? Math.min(s.day, daysIn(month)) : today.getDate() };
    }
    case 'custom': return { ...s, kind, cron: cronOfSentence(s) ?? s.cron };
  }
}
