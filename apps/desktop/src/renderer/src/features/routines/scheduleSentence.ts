// A routine's schedule as one sentence (Weekly on Sat at 4:00 PM): its kind, and the parts that kind reads, kept as the
// person switches kinds. Every repeating kind is a cron the computer runs; one this can't read back stays Custom. Once
// is a date and a time (the routine's `once`).
import { parseTimeValue, timeValue } from '@appubot/chat-core';

export type SchedKind = 'once' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
export const SCHED_KINDS: SchedKind[] = ['once', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'custom'];

/** Monday first, as a week reads (cron numbers Sunday 0) */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
export const WEEKDAYS = [1, 2, 3, 4, 5];
/** how many hours apart an hourly routine can run */
export const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];
export const CRON_MAX = 255;

export interface Sentence {
  kind: SchedKind;
  /** HH:MM, for once, daily, weekly, monthly and yearly */
  time: string;
  /** once: YYYY-MM-DD */
  date: string;
  /** hourly: the minute past the hour, every `every` hours from `from` to `to` (both whole hours, 0-23) */
  minute: number;
  every: number;
  from: number;
  to: number;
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

export const DEFAULT_SENTENCE: Sentence = { kind: 'daily', time: '09:00', date: dateValue(Date.now()), minute: 0, every: 1, from: 0, to: 23, days: [...WEEKDAYS], weekday: 1, day: 1, month: 1, cron: '0 9 * * 1-5' };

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
export function sentenceFrom(cron: string): Sentence {
  const base: Sentence = { ...DEFAULT_SENTENCE, cron: cron.trim() };
  const custom: Sentence = { ...base, kind: 'custom' };
  const f = cron.trim().split(/\s+/);
  if (f.length !== 5) return custom;
  const [mi, ho, dom, mon, dow] = f as [string, string, string, string, string];
  const minute = num(mi, 0, 59);
  if (minute === null) return custom;
  const hour = num(ho, 0, 23);
  if (hour === null) {
    // hourly: *, */N, A-B or A-B/N, on a list of days
    const h = /^(?:\*|(\d{1,2})-(\d{1,2}))(?:\/(\d{1,2}))?$/.exec(ho);
    const days = daysOf(dow);
    if (!h || dom !== '*' || mon !== '*' || !days) return custom;
    const from = h[1] === undefined ? 0 : num(h[1], 0, 23);
    const to = h[2] === undefined ? 23 : num(h[2], 0, 23);
    const every = h[3] === undefined ? 1 : Number(h[3]);
    if (from === null || to === null || to < from || !HOUR_STEPS.includes(every)) return custom;
    return { ...base, kind: 'hourly', minute, every, from, to, days };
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
export function sentenceOf(r: { schedule: string; once?: number | null }): Sentence {
  if (r.once == null) return sentenceFrom(r.schedule);
  const d = new Date(r.once);
  return { ...DEFAULT_SENTENCE, kind: 'once', date: dateValue(r.once), time: timeValue(d.getHours(), d.getMinutes()), cron: r.schedule };
}

/** a one-off's time, here (null for a date that doesn't exist) */
export function onceAt(s: Pick<Sentence, 'date' | 'time'>): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s.date);
  const t = parseTimeValue(s.time);
  if (!m || !t) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), t.hour, t.minute);
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d.getTime() : null;
}

export type SchedProblem = 'pickDay' | 'noDate' | 'past' | 'cronMissing' | 'cronLong' | 'cronBad';

/** what keeps a sentence from being a schedule, if anything */
export function problemOf(s: Sentence, now = Date.now()): SchedProblem | null {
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
export function hintOf(s: Sentence): 'monthSkips' | 'leapDay' | 'cronFields' | null {
  if (s.kind === 'monthly' && s.day > 28) return 'monthSkips';
  if (s.kind === 'yearly' && s.month === 2 && s.day === 29) return 'leapDay';
  if (s.kind === 'custom') return 'cronFields';
  return null;
}

/** The cron for a sentence (a one-off's: its minute on its day), or null while it has a problem. */
export function cronOfSentence(s: Sentence, now = Date.now()): string | null {
  if (problemOf(s, now)) return null;
  if (s.kind === 'custom') return s.cron.trim();
  if (s.kind === 'once') { const d = new Date(onceAt(s)!); return `${d.getMinutes()} ${d.getHours()} ${d.getDate()} ${d.getMonth() + 1} *`; }
  if (s.kind === 'hourly') {
    const whole = s.from === 0 && s.to === 23;
    const hours = whole ? (s.every === 1 ? '*' : `*/${s.every}`) : `${s.from}-${s.to}${s.every === 1 ? '' : `/${s.every}`}`;
    return `${s.minute} ${hours} * * ${dayField(s.days)}`;
  }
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
export function scheduleFields(s: Sentence, was?: { once?: number | null }, now = Date.now()): { schedule: string; once?: number | null } | null {
  const schedule = cronOfSentence(s, now);
  if (!schedule) return null;
  if (s.kind === 'once') return { schedule, once: onceAt(s)! };
  return was?.once != null ? { schedule, once: null } : { schedule };
}

/** Switching kind keeps what was picked: Custom starts from the cron so far, a day carries between weekly and daily. */
export function switchKind(s: Sentence, kind: SchedKind): Sentence {
  if (kind === s.kind) return s;
  if (kind === 'custom') return { ...s, kind, cron: cronOfSentence(s) ?? s.cron };
  if (kind === 'weekly' && s.kind === 'daily' && s.days.length) return { ...s, kind, weekday: WEEK.find((d) => s.days.includes(d))! };
  if (kind === 'daily' && s.kind === 'weekly') return { ...s, kind, days: [s.weekday] };
  return { ...s, kind };
}
