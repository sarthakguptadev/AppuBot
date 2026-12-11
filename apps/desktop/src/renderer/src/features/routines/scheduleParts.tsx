// The parts of the schedule sentence that open a small panel: a time (typed hour and minute, AM/PM on a 12-hour
// clock) and days (a strip of seven, Sunday first). The chips read short: "9 AM", "Mon–Fri", "4 days".
import { clockHours, clockTime, intlLocale, parseTimeValue, shortDayName, timeValue } from '@appubot/chat-core';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Button, Icon, Menu, Popover, cn } from '../../components/ui';
import { Check, ChevronLeft, ChevronRight } from '../../components/ui/icons';
import { radioTarget } from '../../components/ui/menuKeys';
import { tn, useT } from '../../lib/i18n';
import { DEFAULT_WINDOW, HOUR_STEPS, WEEKDAYS, dateValue, runsPerDay, type HoursWindow } from './scheduleSentence';

/** a part of the sentence: its value, opening its choices */
export const CHIP = 'sched-chip squircle inline-flex h-7 min-w-0 max-w-full shrink-0 items-center gap-1.5 rounded-[4px] bg-surface-2 px-3 text-lead whitespace-nowrap text-fg outline-none hover:bg-surface-3 hover:shadow-[inset_0_0_0_1px_var(--ab-hairline)] aria-expanded:bg-surface-3 aria-expanded:shadow-[inset_0_0_0_1px_var(--ab-hairline)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] disabled:opacity-50';
/** the days in the strip: Sunday first */
const STRIP = [0, 1, 2, 3, 4, 5, 6];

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

const dayName = (d: number, weekday: 'long' | 'narrow') => new Date(2024, 0, 7 + d).toLocaleDateString(intlLocale(), { weekday });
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

/** a chip that opens a small panel under it */
function PanelChip({ label, text, title, children }: { label: string; text: string; title?: string; children: ReactNode }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={anchor} type="button" title={title} aria-label={`${label}: ${title ?? text}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={CHIP}>
        <span className="min-w-0 truncate">{text}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={label} className="rounded-[12px] p-2">
        {children}
      </Popover>
    </>
  );
}

/** a time: its chip opens a typed hour and minute, and AM/PM on a 12-hour clock */
export function TimeChip({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <PanelChip label={label} text={timeName(value)}><ClockInput label={label} value={value} onChange={onChange} /></PanelChip>;
}

const pad = (n: number) => String(n).padStart(2, '0');
const wrap = (n: number, min: number, max: number) => ((((n - min) % (max - min + 1)) + (max - min + 1)) % (max - min + 1)) + min;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
/** AM and PM as this language writes them */
const periods = (): [string, string] => {
  const part = (h: number) => new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', hourCycle: 'h12' }).formatToParts(new Date(2000, 0, 1, h)).find((p) => p.type === 'dayPeriod')?.value;
  return [part(9) ?? 'AM', part(21) ?? 'PM'];
};

const SEGMENT = 'h-9 w-12 rounded-[8px] bg-surface-2 text-center text-lead text-fg tabular-nums outline-none focus:bg-surface-3';

function ClockInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const twelve = twelveHour();
  const { hour, minute } = parseTimeValue(value) ?? { hour: 9, minute: 0 };
  const pm = hour >= 12;
  const shownHour = (h: number) => (twelve ? String(h % 12 || 12) : pad(h));
  const [h, setH] = useState(() => shownHour(hour));
  const [m, setM] = useState(() => pad(minute));
  useEffect(() => { setH(shownHour(hour)); setM(pad(minute)); }, [hour, minute, twelve]);
  const put = (h24: number, min: number) => {
    const v = timeValue(h24, min);
    if (v !== value) onChange(v);
    setH(shownHour(h24));
    setM(pad(min));
  };
  const typed = (s: string, fallback: number) => { const n = Number.parseInt(s, 10); return Number.isFinite(n) ? n : fallback; };
  // a 12-hour clock takes 0 as midnight and 13-23 as the afternoon; else the hour keeps its half of the day
  const fromTwelve = (n: number, afternoon: boolean) => (n === 0 ? 0 : n > 12 && n < 24 ? n : (clamp(n, 1, 12) % 12) + (afternoon ? 12 : 0));
  const commitHour = () => { const n = typed(h, twelve ? hour % 12 || 12 : hour); put(twelve ? fromTwelve(n, pm) : clamp(n, 0, 23), minute); };
  const commitMinute = () => put(hour, clamp(typed(m, minute), 0, 59));
  const keys = (field: 'hour' | 'minute') => (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); if (field === 'hour') commitHour(); else commitMinute(); return; }
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const by = e.key === 'ArrowUp' ? 1 : -1;
    if (field === 'minute') put(hour, wrap(minute + by, 0, 59));
    else if (twelve) put((wrap((hour % 12 || 12) + by, 1, 12) % 12) + (pm ? 12 : 0), minute);
    else put(wrap(hour + by, 0, 23), minute);
  };
  const digits = (s: string) => s.replace(/\D/g, '').slice(0, 2);
  const [am, pmName] = periods();
  const half = (afternoon: boolean) => { if (afternoon !== pm) put((hour % 12) + (afternoon ? 12 : 0), minute); };
  const group = useRef<HTMLDivElement>(null);
  const onPeriodKey = (e: ReactKeyboardEvent) => {
    const next = radioTarget(e.key, pm ? 1 : 0, 2);
    if (next === null) return;
    e.preventDefault();
    half(next === 1);
    group.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div className="flex items-center gap-1.5">
      <input
        autoFocus
        inputMode="numeric"
        maxLength={2}
        aria-label={`${label} · ${t('planning.sched.hour')}`}
        value={h}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setH(digits(e.target.value))}
        onKeyDown={keys('hour')}
        onBlur={commitHour}
        className={SEGMENT}
      />
      <span aria-hidden className="text-muted">:</span>
      <input
        inputMode="numeric"
        maxLength={2}
        aria-label={`${label} · ${t('planning.sched.minute')}`}
        value={m}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setM(digits(e.target.value))}
        onKeyDown={keys('minute')}
        onBlur={commitMinute}
        className={SEGMENT}
      />
      {twelve ? (
        <div ref={group} role="radiogroup" aria-label={label} onKeyDown={onPeriodKey} className="ms-1 flex rounded-[8px] bg-surface-2 p-0.5">
          {[am, pmName].map((name, i) => {
            const on = (i === 1) === pm;
            return (
              <button
                key={name}
                type="button"
                role="radio"
                aria-checked={on}
                tabIndex={on ? 0 : -1}
                onClick={() => half(i === 1)}
                className={cn('h-8 min-w-11 rounded-[6px] px-2 text-copy font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', on ? 'bg-fg text-bg' : 'text-muted hover:text-fg')}
              >
                {name}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

const DAY = 'grid size-8 place-items-center rounded-full text-copy font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';
const dayLook = (on: boolean) => (on ? 'bg-fg text-bg' : 'bg-surface-2 text-fg-2 hover:bg-surface-3 hover:text-fg');

/** several days: a strip of seven to turn on and off (the last one stays on) */
export function DaysChip({ label, days, onChange }: { label: string; days: number[]; onChange: (d: number[]) => void }) {
  const t = useT();
  const full = daySetLabel(days, t);
  const text = dayChipLabel(days, t);
  return (
    <PanelChip label={label} text={text} title={text === full ? undefined : full}>
      <div role="group" aria-label={label} className="flex gap-1">
        {STRIP.map((d) => {
          const on = days.includes(d);
          const only = on && days.length === 1;
          return (
            <button
              key={d}
              type="button"
              aria-label={dayName(d, 'long')}
              aria-pressed={on}
              title={only ? t('planning.sched.oneDay') : undefined}
              onClick={() => { if (!only) onChange(on ? days.filter((x) => x !== d) : [...days, d].sort((a, b) => a - b)); }}
              className={cn(DAY, dayLook(on))}
            >
              {dayName(d, 'narrow')}
            </button>
          );
        })}
      </div>
    </PanelChip>
  );
}

/** one day of the week: a strip of seven to pick from */
export function DayChip({ label, day, onChange }: { label: string; day: number; onChange: (d: number) => void }) {
  const group = useRef<HTMLDivElement>(null);
  const onKey = (e: ReactKeyboardEvent) => {
    const next = radioTarget(e.key, STRIP.indexOf(day), STRIP.length);
    if (next === null) return;
    e.preventDefault();
    onChange(STRIP[next]!);
    group.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <PanelChip label={label} text={shortDayName(day)}>
      <div ref={group} role="radiogroup" aria-label={label} onKeyDown={onKey} className="flex gap-1">
        {STRIP.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={d === day} tabIndex={d === day ? 0 : -1} aria-label={dayName(d, 'long')} onClick={() => onChange(d)} className={cn(DAY, dayLook(d === day))}>
            {dayName(d, 'narrow')}
          </button>
        ))}
      </div>
    </PanelChip>
  );
}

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
const timeName24 = (v: string) => { const t = parseTimeValue(v) ?? { hour: 0, minute: 0 }; return clockTime(new Date(2000, 0, 1, t.hour, t.minute).getTime()); };


/** An hourly routine's hours: all day, or between two times; how many runs that makes a day; how far apart they are. */
export function HoursChip({ label, window, every, minute, onWindow, onEvery }: {
  label: string; window: HoursWindow | null; every: number; minute: number; onWindow: (w: HoursWindow | null) => void; onEvery: (n: number) => void;
}) {
  const t = useT();
  const last = useRef<HoursWindow>(window ?? DEFAULT_WINDOW);
  if (window) last.current = window;
  const text = hoursLabel(window, minute, t);
  const rows = useRef<HTMLDivElement>(null);
  const pick = (between: boolean) => onWindow(between ? window ?? last.current : null);
  const onKey = (e: ReactKeyboardEvent) => {
    const next = radioTarget(e.key, window ? 1 : 0, 2);
    if (next === null) return;
    e.preventDefault();
    pick(next === 1);
    rows.current?.querySelectorAll('button')[next]?.focus();
  };
  const option = (between: boolean, name: string) => {
    const on = !!window === between;
    return (
      <button
        type="button"
        role="radio"
        aria-checked={on}
        tabIndex={on ? 0 : -1}
        onClick={() => pick(between)}
        className={cn('squircle flex min-h-9 w-full items-center gap-2 rounded-[8px] px-3 py-2 text-start text-lead text-fg outline-none hover:bg-surface-2 focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]', on && 'bg-surface-2')}
      >
        <span className="min-w-0 flex-1">{name}</span>
        {on ? <Icon icon={Check} size={16} className="shrink-0 text-fg" /> : null}
      </button>
    );
  };
  return (
    <PanelChip label={label} text={text} title={text}>
      <div className="-m-1 flex w-60 flex-col gap-1">
        <div ref={rows} role="radiogroup" aria-label={label} onKeyDown={onKey} className="flex flex-col gap-0.5">
          {option(false, t('planning.sched.allDay'))}
          {option(true, t('planning.sched.between'))}
        </div>
        {window ? (
          <div className="flex flex-col gap-1.5 px-3 pt-1 pb-2">
            <div className="flex items-center gap-2">
              <TimeChip label={t('planning.sched.start')} value={window.start} onChange={(start) => onWindow({ ...window, start })} />
              <span aria-hidden className="text-lead text-muted">–</span>
              <TimeChip label={t('planning.sched.end')} value={window.end} onChange={(end) => onWindow({ ...window, end })} />
            </div>
            <p aria-live="polite" className="text-copy text-muted">{tn('planning.sched.runsPerDay', runsPerDay({ window, every }))}</p>
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-2 pt-2 pe-1 pb-1 ps-3 hairline-t">
          <span aria-hidden className="text-lead text-fg-2">{t('planning.sched.repeat')}</span>
          <Menu
            align="end"
            label={t('planning.sched.repeat')}
            items={HOUR_STEPS.map((n) => ({ label: everyName(n, t), checked: n === every, onSelect: () => onEvery(n) }))}
            trigger={(p) => <button {...p} type="button" aria-label={`${t('planning.sched.repeat')}: ${everyName(every, t)}`} className={CHIP}>{everyName(every, t)}</button>}
          />
        </div>
      </div>
    </PanelChip>
  );
}

/** Hourly, else every 3 hours */
const everyName = (n: number, t: (k: string) => string) => (n === 1 ? t('planning.sched.hourly') : `${t('planning.sched.every')} ${new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(n)}`);

/** the year a yearly routine's dates are picked in: a leap year, so February has its 29th */
export const YEARLY_YEAR = 2024;
const parseDate = (v: string) => { const [y = 1970, m = 1, d = 1] = v.split('-').map(Number); return new Date(y, m - 1, d); };
const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1);
/** arrow keys: a day either way, a week up or down */
const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/**
 * A date: its chip opens a month to pick from. A one-off's starts at today (past days can't be picked), with the
 * weekdays over it; a yearly one's is a month and a day in any year, its months going round.
 */
export function DateChip({ label, value, onChange, yearly = false }: { label: string; value: string; onChange: (v: string) => void; yearly?: boolean }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const picked = parseDate(value);
  const thisYear = new Date().getFullYear();
  const text = Number.isNaN(picked.getTime()) ? '—' : picked.toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric', ...(yearly || picked.getFullYear() === thisYear ? {} : { year: 'numeric' }) });
  const full = yearly ? text : picked.toLocaleDateString(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <>
      <button ref={anchor} type="button" title={text} aria-label={`${label}: ${full}`} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} className={CHIP}>
        <span className="min-w-0 truncate">{text}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={label} className="rounded-[12px] p-2">
        <MonthGrid value={value} yearly={yearly} onPick={(v) => { onChange(v); setOpen(false); anchor.current?.focus(); }} />
      </Popover>
    </>
  );
}

function MonthGrid({ value, yearly, onPick }: { value: string; yearly: boolean; onPick: (v: string) => void }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = dateValue(today.getTime());
  const [month, setMonth] = useState(() => monthStart(parseDate(value)));
  const [focusKey, setFocusKey] = useState(value);
  const grid = useRef<HTMLDivElement>(null);
  const pending = useRef<string | null>(null);
  useEffect(() => {
    if (!pending.current) return;
    grid.current?.querySelector<HTMLElement>(`[data-date="${pending.current}"]`)?.focus();
    pending.current = null;
  });
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const keys = Array.from({ length: count }, (_, i) => dateValue(new Date(month.getFullYear(), month.getMonth(), i + 1).getTime()));
  const past = (k: string) => !yearly && k < todayKey;
  const stop = keys.includes(focusKey) && !past(focusKey) ? focusKey : keys.find((k) => !past(k)) ?? '';
  // a yearly date stays in its one year: past December is January again
  const inYear = (d: Date) => (yearly && d.getFullYear() !== YEARLY_YEAR ? new Date(YEARLY_YEAR, d.getMonth(), d.getDate()) : d);
  const show = (by: number) => setMonth(inYear(new Date(month.getFullYear(), month.getMonth() + by, 1)));
  const canBack = yearly || month.getTime() > monthStart(today).getTime();
  const title = month.toLocaleDateString(intlLocale(), yearly ? { month: 'long' } : { month: 'long', year: 'numeric' });
  const onKey = (e: ReactKeyboardEvent<HTMLButtonElement>, key: string) => {
    const step = STEPS[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const by = rtl && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') ? -step : step;
    const d = parseDate(key);
    const next = inYear(new Date(d.getFullYear(), d.getMonth(), d.getDate() + by));
    const nextKey = dateValue(next.getTime());
    if (past(nextKey)) return;
    setFocusKey(nextKey);
    setMonth(monthStart(next));
    pending.current = nextKey;
  };
  const t = useT();
  return (
    <div className="grid w-[236px] gap-1">
      <div className="flex items-center justify-between pb-1">
        <Button variant="ghost" size="icon-xs" icon={ChevronLeft} aria-label={`${t('planning.previous')} · ${t('planning.month')}`} className="rtl:-scale-x-100" disabled={!canBack} onClick={() => show(-1)} />
        <span aria-live="polite" className="text-copy font-medium text-fg">{title}</span>
        <Button variant="ghost" size="icon-xs" icon={ChevronRight} aria-label={`${t('planning.next')} · ${t('planning.month')}`} className="rtl:-scale-x-100" onClick={() => show(1)} />
      </div>
      {yearly ? null : (
        <div aria-hidden className="grid grid-cols-7 gap-0.5 text-center text-ui text-muted">
          {STRIP.map((d) => <span key={d}>{dayName(d, 'narrow')}</span>)}
        </div>
      )}
      <div ref={grid} role="group" aria-label={title} className="grid grid-cols-7 gap-0.5">
        {yearly ? null : Array.from({ length: month.getDay() }, (_, i) => <span key={`b${i}`} />)}
        {keys.map((k) => {
          const d = parseDate(k);
          const on = k === value;
          return (
            <button
              key={k}
              type="button"
              data-date={k}
              tabIndex={k === stop ? 0 : -1}
              disabled={past(k)}
              aria-pressed={on}
              aria-current={!yearly && k === todayKey ? 'date' : undefined}
              aria-label={d.toLocaleDateString(intlLocale(), yearly ? { month: 'long', day: 'numeric' } : { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}
              onFocus={() => setFocusKey(k)}
              onKeyDown={(e) => onKey(e, k)}
              onClick={() => onPick(k)}
              className={cn(DAY, 'disabled:opacity-[.32]', on ? 'bg-fg text-bg' : 'text-fg-2 hover:bg-surface-2 hover:text-fg enabled:active:bg-surface-3', !on && !yearly && k === todayKey && 'text-accent')}
            >
              {d.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
