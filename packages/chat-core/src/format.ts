import { intlLocale, t, tn } from './i18n';
import { shortDayName } from './schedule';
export function timeAgo(ts: number | undefined, now = Date.now()): string {
  if (!ts) return '';
  const s = Math.round((now - ts) / 1000);
  if (s < 45) return t('shared.time.now');
  const m = Math.round(s / 60);
  if (m < 60) return t('shared.time.minutes', { count: m });
  const h = Math.round(m / 60);
  if (h < 24) return t('shared.time.hours', { count: h });
  const d = Math.round(h / 24);
  if (d < 7) return t('shared.time.days', { count: d });
  return new Date(ts).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' });
}

/** How clock times read: the system's own habit, or always 12-hour (7:28 PM) / 24-hour (19:28). */
export type ClockStyle = 'auto' | '12h' | '24h';
let clockStyle: ClockStyle = 'auto';

/** Every clock time this module writes follows it (the app sets it from its Appearance setting). */
export function setClockStyle(style: ClockStyle): void {
  clockStyle = style;
}

/** `toLocale*String` options for the clock style. */
export function clockHours(): { hourCycle?: 'h12' | 'h23' } {
  return clockStyle === '12h' ? { hourCycle: 'h12' } : clockStyle === '24h' ? { hourCycle: 'h23' } : {};
}

export function timeUntil(ts: number | undefined, now = Date.now()): string {
  if (!ts) return '-';
  const s = Math.round((ts - now) / 1000);
  if (s <= 0) return t('shared.time.due');
  if (s < 60) return t('shared.time.inSeconds', { count: s });
  const m = Math.round(s / 60);
  if (m < 60) return t('shared.time.inMinutes', { count: m });
  const h = Math.round(m / 60);
  if (h < 48) return t('shared.time.inHours', { count: h });
  return new Date(ts).toLocaleString(intlLocale(), { weekday: 'short', hour: 'numeric', minute: '2-digit', ...clockHours() });
}

export function clockTime(ts: number): string {
  return new Date(ts).toLocaleTimeString(intlLocale(), { hour: 'numeric', minute: '2-digit', ...clockHours() });
}

/** Live clocks (adapted from Synara, MIT): floored; "12s", "1m 4s", "1m", "1h 5m", "1h", "1d 2h", "1d". */
export function formatClockDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return t('shared.time.seconds', { count: s });
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3_600);
  const d = t('shared.time.days', { count: days });
  const h = t('shared.time.hours', { count: hours });
  if (days > 0) return hours > 0 ? `${d} ${h}` : d;
  const minutes = Math.floor((s % 3_600) / 60);
  const seconds = s % 60;
  const m = t('shared.time.minutes', { count: minutes });
  if (hours > 0) return minutes > 0 ? `${h} ${m}` : h;
  return seconds > 0 ? `${m} ${t('shared.time.seconds', { count: seconds })}` : m;
}

/** Settled spans, once a run ends: "850ms", "4.2s", "23s", then the clock format, rounded. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return t('shared.time.ms', { count: 0 });
  if (ms < 1_000) return t('shared.time.ms', { count: Math.max(1, Math.round(ms)) });
  if (ms < 10_000) return t('shared.time.seconds', { count: (ms / 1_000).toFixed(1) });
  if (ms < 60_000) return t('shared.time.seconds', { count: Math.round(ms / 1_000) });
  return formatClockDuration(Math.round(ms / 1_000) * 1_000);
}

export function bytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return t('shared.size.b', { n });
  const units = ['kb', 'mb', 'gb', 'tb'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  // Rounding happens after the unit check, so 1048575 bytes (1023.999 KB) was "1024 KB".
  let shown: number | string = v < 10 ? v.toFixed(1) : Math.round(v);
  if (Number(shown) >= 1024 && i < units.length - 1) {
    v = Number(shown) / 1024;
    i++;
    shown = v < 10 ? v.toFixed(1) : Math.round(v);
  }
  return t(`shared.size.${units[i]}`, { n: shown });
}

/** "a, b and c", in the interface's language. */
export function joinList(items: string[]): string {
  if (items.length < 2) return items[0] ?? '';
  return t('shared.list.and', { list: items.slice(0, -1).join(t('shared.list.separator')), last: items[items.length - 1]! });
}

export function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

export function basename(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function at(h: string, m: string): string {
  const hh = Number(h);
  const mm = Number(m);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return `${h}:${m}`;
  const d = new Date(2000, 0, 1, hh, mm);
  return d.toLocaleTimeString(intlLocale(), { hour: 'numeric', minute: '2-digit', ...clockHours() });
}

/** Human description for common cron shapes; falls back to the raw expression. */
export function cronToHuman(expr: string): string {
  const f = expr.trim().split(/\s+/);
  if (f.length === 6) f.shift(); // drop seconds
  if (f.length !== 5) return expr;
  const [min, hour, dom, mon, dow] = f as [string, string, string, string, string];
  const num = /^\d+$/;
  if (min === '*' && hour === '*' && dom === '*' && mon === '*' && dow === '*') return t('shared.schedule.everyMinute');
  const everyMin = /^\*\/(\d+)$/.exec(min);
  if (everyMin && hour === '*' && dom === '*' && mon === '*' && dow === '*') return tn('shared.schedule.everyMinutes', Number(everyMin[1]));
  if (num.test(min) && hour === '*' && dom === '*' && mon === '*' && dow === '*') return min === '0' ? t('shared.schedule.everyHour') : t('shared.schedule.everyHourAt', { minute: min.padStart(2, '0') });
  const everyHour = /^\*\/(\d+)$/.exec(hour);
  if (num.test(min) && everyHour && dom === '*' && mon === '*' && dow === '*') return tn('shared.schedule.everyHours', Number(everyHour[1]));
  // every N hours between two hours, on some days: "Every 2 hours, 9 AM–5 PM, weekdays"
  const span = /^(?:\*|(\d{1,2})-(\d{1,2}))(?:\/(\d{1,2}))?$/.exec(hour);
  const minStep = /^\*\/(\d+)$/.exec(min);
  if ((num.test(min) || (minStep && !span?.[3])) && span && dom === '*' && mon === '*' && (span[1] !== undefined || dow !== '*')) {
    const every = Number(span[3] ?? 1);
    let what = minStep ? tn('shared.schedule.everyMinutes', Number(minStep[1]))
      : every === 1 ? (min === '0' ? t('shared.schedule.everyHour') : t('shared.schedule.everyHourAt', { minute: min.padStart(2, '0') })) : tn('shared.schedule.everyHours', every);
    if (span[1] !== undefined) what = t('shared.schedule.between', { what, from: hourOf(Number(span[1])), to: hourOf(Number(span[2])) });
    const days = dayNames(dow);
    if (dow !== '*' && days) return t('shared.schedule.onDays', { what, days: dow === '1-5' ? t('shared.schedule.weekdays') : joinList(days) });
    if (dow === '*') return what;
  }
  if (num.test(min) && num.test(hour) && mon === '*') {
    const time = at(hour, min);
    if (dom === '*' && dow === '*') return t('shared.schedule.everyDayAt', { time });
    if (dom === '*' && (dow === '1-5' || dow === 'MON-FRI')) return t('shared.schedule.weekdaysAt', { time });
    if (dom === '*' && (dow === '0,6' || dow === '6,0' || dow === 'SAT,SUN')) return t('shared.schedule.weekendsAt', { time });
    if (dom === '*' && /^\d$/.test(dow)) return t(`shared.schedule.every.${DAYS[Number(dow) % 7]}`, { time });
    // a list of days ("1,3,5", "2-4"): "Mon, Wed and Fri at 9:00 AM"
    if (dom === '*' && /^[\d,-]+$/.test(dow)) {
      const days = new Set<number>();
      for (const part of dow.split(',')) {
        const r = /^(\d)-(\d)$/.exec(part);
        if (r) for (let d = Number(r[1]); d <= Number(r[2]); d++) days.add(d % 7);
        else if (/^\d$/.test(part)) days.add(Number(part) % 7);
      }
      const names = [...days].sort((a, b) => a - b).map(shortDayName);
      if (names.length > 1) return t('shared.schedule.daysAt', { days: joinList(names), time });
    }
    if (num.test(dom) && dow === '*') return t('shared.schedule.monthlyAt', { day: dom, time });
  }
  // once a year: "Every year on Mar 15 at 9:00 AM"
  if (num.test(min) && num.test(hour) && num.test(dom) && num.test(mon) && dow === '*' && Number(mon) >= 1 && Number(mon) <= 12) {
    const date = new Date(2000, Number(mon) - 1, Number(dom)).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric' });
    return t('shared.schedule.yearlyAt', { date, time: at(hour, min) });
  }
  return expr;
}

/** an hour of the day as a clock shows it (9 AM, 17:00) */
function hourOf(h: number): string {
  const twelve = new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', ...clockHours() }).resolvedOptions().hourCycle?.startsWith('h1');
  const d = new Date(2000, 0, 1, h);
  return twelve ? d.toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() }) : d.toLocaleTimeString(intlLocale(), { hour: 'numeric', minute: '2-digit', ...clockHours() });
}

/** a cron day-of-week list as short day names, Monday first (null when it isn't a plain list) */
function dayNames(dow: string): string[] | null {
  if (!/^[\d,-]+$/.test(dow)) return null;
  const days = new Set<number>();
  for (const part of dow.split(',')) {
    const r = /^(\d)-(\d)$/.exec(part);
    if (r) for (let d = Number(r[1]); d <= Number(r[2]); d++) days.add(d % 7);
    else if (/^\d$/.test(part)) days.add(Number(part) % 7);
    else return null;
  }
  return [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(shortDayName);
}

/** A routine's schedule in words: a one-off's day and time ("Once on Jan 10, 2031 at 4:00 PM"), else its cron's. */
export function routineScheduleText(r: { schedule: string; once?: number | null }): string {
  if (r.once == null) return cronToHuman(r.schedule);
  const date = new Date(r.once).toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric', year: 'numeric' });
  return t('shared.schedule.onceAt', { date, time: clockTime(r.once) });
}

/** Sidebar stamp (the bot roster's): today → clock time, yesterday → "Yesterday", this week → weekday, this year → "23 Oct", else M/D/YY. */
export function rosterTime(ts: number | undefined, now = Date.now()): string {
  if (!ts) return '';
  const d = new Date(ts);
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const day = new Date(ts); day.setHours(0, 0, 0, 0);
  const days = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  if (days <= 0) return d.toLocaleTimeString(intlLocale(), { hour: 'numeric', minute: '2-digit', ...clockHours() });
  if (days === 1) return t('shared.time.yesterday');
  if (days < 7) return d.toLocaleDateString(intlLocale(), { weekday: 'short' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  // this year by its month's name ("23 Oct": a bare "23/10" reads as a fraction beside the clock times); older, the short date
  return d.toLocaleDateString(intlLocale(), sameYear ? { month: 'short', day: 'numeric' } : { month: 'numeric', day: 'numeric', year: '2-digit' });
}
