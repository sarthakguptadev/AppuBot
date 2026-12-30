// A schedule's parts in words, short enough for a chip: a time (4 PM, 8:55 AM), a set of days (Mon–Fri, 4 days), an
// hourly routine's hours (9 AM–6 PM) and how far apart its runs are. `t` reads the `planning.sched.*` strings.
import { clockHours, clockTime } from './format';
import { intlLocale } from './i18n';
import { parseTimeValue, shortDayName } from './schedule';
import { WEEKDAYS, type HoursWindow } from './scheduleSentence';

/** whether this language reads the clock in 12 hours */
export const twelveHour = (): boolean => !!new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', ...clockHours() }).resolvedOptions().hourCycle?.startsWith('h1');

/** an hour: 4 PM on a 12-hour clock, 16:00 on a 24-hour one */
export const hourName = (h: number): string => (twelveHour()
  ? new Date(2000, 0, 1, h).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() })
  : clockTime(new Date(2000, 0, 1, h).getTime()));
/** a time as a chip shows it: on the hour just the hour (4 PM), else with its minutes (8:55 AM) */
export const timeName = (v: string): string => {
  const t = parseTimeValue(v) ?? { hour: 9, minute: 0 };
  return t.minute ? clockTime(new Date(2000, 0, 1, t.hour, t.minute).getTime()) : hourName(t.hour);
};

const pad = (n: number) => String(n).padStart(2, '0');
const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** a set of days in words: Every day, Weekdays, Weekends, else runs of three or more as a range (Mon–Fri) */
export function daySetLabel(days: number[], t: (k: string) => string): string {
  const set = [...new Set(days)].sort((a, b) => a - b);
  if (set.length === 7) return t('planning.sched.everyDay');
  if (same(set, WEEKDAYS)) return t('planning.sched.weekdays');
  if (same(set, [0, 6])) return t('planning.sched.weekends');
  const runs: number[][] = [];
  for (const d of set) {
    const run = runs[runs.length - 1];
    if (run && run[run.length - 1] === d - 1) run.push(d);
    else runs.push([d]);
  }
  // Saturday runs on into Sunday
  const first = runs[0], last = runs[runs.length - 1];
  if (runs.length > 1 && first?.[0] === 0 && last?.[last.length - 1] === 6 && first.length + last.length >= 3) { runs.shift(); last.push(...first); }
  return runs.map((r) => (r.length < 3 ? r.map(shortDayName).join(', ') : `${shortDayName(r[0]!)}–${shortDayName(r[r.length - 1]!)}`)).join(', ');
}

/** the days chip's text: the set in words, or how many days when that runs long */
export function dayChipLabel(days: number[], t: (k: string) => string): string {
  const label = daySetLabel(days, t);
  return label.length > 13 ? new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(new Set(days).size) : label;
}

/** AM and PM as this language writes them */
export const periods = (): [string, string] => {
  const part = (h: number) => new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', hourCycle: 'h12' }).formatToParts(new Date(2000, 0, 1, h)).find((p) => p.type === 'dayPeriod')?.value;
  return [part(9) ?? 'AM', part(21) ?? 'PM'];
};

/** a time's hour and minute on a 12-hour clock without its AM/PM: 9, 9:30 */
const shortDigits = (v: string) => { const t = parseTimeValue(v) ?? { hour: 0, minute: 0 }; return `${t.hour % 12 || 12}${t.minute ? `:${pad(t.minute)}` : ''}`; };
const afternoon = (v: string) => (parseTimeValue(v)?.hour ?? 0) >= 12;

/** an hourly window as its chip reads: All day (at :MM), 9–6 PM in one half of the day, else 9 AM–6 PM */
export function hoursLabel(window: HoursWindow | null, minute: number, t: (k: string, v?: Record<string, string | number>) => string): string {
  if (!window) return minute > 0 ? t('planning.sched.allDayAt', { minute: pad(minute) }) : t('planning.sched.allDay');
  if (!twelveHour()) return `${timeName24(window.start)}–${timeName24(window.end)}`;
  if (afternoon(window.start) === afternoon(window.end) && window.end >= window.start) return `${shortDigits(window.start)}–${shortDigits(window.end)} ${periods()[afternoon(window.start) ? 1 : 0]}`;
  return `${timeName(window.start)}–${timeName(window.end)}`;
}
/** a time with its minutes always, for a 24-hour clock */
const timeName24 = (v: string) => { const t = parseTimeValue(v) ?? { hour: 0, minute: 0 }; return clockTime(new Date(2000, 0, 1, t.hour, t.minute).getTime()); };

/** Hourly, else every 3 hours */
export const everyName = (n: number, t: (k: string) => string) => (n === 1 ? t('planning.sched.hourly') : `${t('planning.sched.every')} ${new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(n)}`);
