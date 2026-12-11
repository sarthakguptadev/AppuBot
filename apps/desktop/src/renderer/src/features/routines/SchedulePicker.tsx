// A routine's schedule as one line that reads as a sentence (Weekly on Sat at 4:00 PM): each part a chip with its
// choices, then one line below with the next run, a hint or what is wrong. The state behind it is scheduleSentence.ts.
// The older fields below (SchedState) are the workflow trigger's.
import { Cron } from 'croner';
import { clockHours, clockTime, cronToSpec, intlLocale, parseTimeValue, shortDayName, specToCron, timeValue, type ScheduleSpec } from '@appubot/chat-core';
import { useRef, useState } from 'react';
import { Button, FIELD_HINT, Icon, Menu, Popover, cn, type MenuItems } from '../../components/ui';
import { ChevronLeft, ChevronRight, Clock } from '../../components/ui/icons';
import { useT } from '../../lib/i18n';
import { CRON_MAX, HOUR_STEPS, SCHED_KINDS, WEEK, WEEKDAYS, cronOfSentence, dateValue, daysIn, hintOf, onceAt, problemOf, switchKind, type Sentence } from './scheduleSentence';

type Freq = ScheduleSpec['kind'];

/** Loose shape check for a 5/6-field cron expression. */
function looksLikeCron(expr: string): boolean {
  const f = expr.trim().split(/\s+/);
  return (f.length === 5 || f.length === 6) && f.every((x) => /^[\d*/,\-A-Za-z?LW#]+$/.test(x));
}

/** The editor's schedule fields, all kept as the user switches between frequencies. */
export interface SchedState { freq: Freq; time: string; minute: number; days: number[]; day: number; cron: string }
export const DEFAULT_SCHED: SchedState = { freq: 'weekdays', time: '09:00', minute: 0, days: [1, 3, 5], day: 1, cron: '0 9 * * 1-5' };

export function schedFrom(cron: string): SchedState {
  const s = cronToSpec(cron);
  const base = { ...DEFAULT_SCHED, cron: cron.trim() };
  switch (s.kind) {
    case 'hourly': return { ...base, freq: 'hourly', minute: s.minute };
    case 'daily': case 'weekdays': return { ...base, freq: s.kind, time: timeValue(s.hour, s.minute) };
    case 'days': return { ...base, freq: 'days', days: s.days, time: timeValue(s.hour, s.minute) };
    case 'monthly': return { ...base, freq: 'monthly', day: s.day, time: timeValue(s.hour, s.minute) };
    case 'custom': return { ...base, freq: 'custom' };
  }
}

/** The cron for what's picked, or null while it isn't complete (no time, no day chosen). */
export function cronOf(st: SchedState): string | null {
  if (st.freq === 'custom') return looksLikeCron(st.cron) ? st.cron.trim() : null;
  if (st.freq === 'hourly') return specToCron({ kind: 'hourly', minute: st.minute });
  const t = parseTimeValue(st.time);
  if (!t) return null;
  if (st.freq === 'days') return st.days.length ? specToCron({ kind: 'days', days: st.days, ...t }) : null;
  if (st.freq === 'monthly') return specToCron({ kind: 'monthly', day: Math.min(31, Math.max(1, st.day)), ...t });
  return specToCron({ kind: st.freq, ...t });
}

/** a part of the sentence: its value, opening its choices */
const CHIP = 'squircle inline-flex h-7 shrink-0 items-center rounded-[8px] bg-surface-2 px-2.5 text-copy text-fg outline-none hover:bg-surface-3 aria-expanded:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] disabled:opacity-50';

function Chip({ label, text, items, scroll }: { label: string; text: string; items: MenuItems; scroll?: boolean }) {
  return (
    <Menu
      align="start"
      label={label}
      scrollAfter={scroll ? 10 : 8}
      items={items}
      trigger={(p) => <button {...p} type="button" aria-label={label + ': ' + text} className={CHIP}>{text}</button>}
    />
  );
}

/** an hour: 4 PM on a 12-hour clock, 16:00 on a 24-hour one */
const hourName = (h: number) => {
  const twelve = new Intl.DateTimeFormat(intlLocale(), { hour: 'numeric', ...clockHours() }).resolvedOptions().hourCycle?.startsWith('h1');
  return twelve ? new Date(2000, 0, 1, h).toLocaleTimeString(intlLocale(), { hour: 'numeric', ...clockHours() }) : clockTime(new Date(2000, 0, 1, h).getTime());
};
/** a time as a chip shows it: on the hour just the hour (4 PM), else with its minutes (8:55 AM) */
const timeName = (v: string) => { const t = parseTimeValue(v) ?? { hour: 9, minute: 0 }; return t.minute ? clockTime(new Date(2000, 0, 1, t.hour, t.minute).getTime()) : hourName(t.hour); };
const monthName = (m: number) => new Date(2000, m - 1, 1).toLocaleDateString(intlLocale(), { month: 'short' });
const hoursName = (n: number) => new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(n);
const minuteName = (m: number) => ':' + String(m).padStart(2, '0');
/** a one-off's day: the date, opening a month to pick from (from today on) */
function DateChip({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const picked = new Date(`${value}T00:00`);
  const valid = !Number.isNaN(picked.getTime());
  const [month, setMonth] = useState(() => { const d = valid ? picked : new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); });
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const first = new Date(month);
  // Monday first: the blanks before the 1st, then each day of the month
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const step = (by: number) => setMonth(new Date(first.getFullYear(), first.getMonth() + by, 1).getTime());
  const text = valid ? picked.toLocaleDateString(intlLocale(), { month: 'short', day: 'numeric', ...(picked.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) }) : '—';
  return (
    <>
      <button ref={anchor} type="button" aria-label={label + ': ' + text} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} className={CHIP}>{text}</button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} label={label} className="w-[252px] p-2">
        <div className="flex items-center gap-1 pb-1">
          <Button variant="ghost" size="icon-xs" icon={ChevronLeft} aria-label={first.toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })} className="rtl:-scale-x-100" disabled={first.getTime() <= new Date(today.getFullYear(), today.getMonth(), 1).getTime()} onClick={() => step(-1)} />
          <span className="flex-1 text-center text-copy font-medium text-fg">{first.toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })}</span>
          <Button variant="ghost" size="icon-xs" icon={ChevronRight} aria-label={new Date(first.getFullYear(), first.getMonth() + 1, 1).toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })} className="rtl:-scale-x-100" onClick={() => step(1)} />
        </div>
        <div role="grid" aria-label={first.toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })} className="grid grid-cols-7 gap-0.5 text-center">
          {WEEK.map((d) => <span key={d} aria-hidden className="py-1 text-note text-muted">{shortDayName(d).slice(0, 2)}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
          {Array.from({ length: count }, (_, i) => {
            const day = new Date(first.getFullYear(), first.getMonth(), i + 1);
            const v = dateValue(day.getTime());
            const on = v === value;
            const past = day.getTime() < today.getTime();
            return (
              <button
                key={v}
                type="button"
                disabled={past}
                aria-pressed={on}
                aria-label={day.toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' })}
                onClick={() => { onChange(v); setOpen(false); }}
                className={cn('squircle grid h-8 place-items-center rounded-[8px] text-copy tabular-nums outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] disabled:text-muted disabled:opacity-50',
                  on ? 'bg-fg text-bg' : 'text-fg hover:bg-surface-2 active:bg-surface-3', day.getTime() === today.getTime() && !on && 'font-semibold text-accent')}
              >
                {i + 1}
              </button>
            );
          })}
        </div>
      </Popover>
    </>
  );
}

const TIMES = Array.from({ length: 96 }, (_, i) => timeValue(Math.floor(i / 4), (i % 4) * 15));
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** How often and when, as one sentence; `onChange` gets the whole schedule. */
export function SchedulePicker({ value: s, onChange }: { value: Sentence; onChange: (s: Sentence) => void }) {
  const t = useT();
  const set = (p: Partial<Sentence>) => onChange({ ...s, ...p });
  const word = (k: string) => <span className="text-copy text-muted">{t('planning.sched.' + k)}</span>;
  const weekdays = s.days.length === 5 && WEEKDAYS.every((d) => s.days.includes(d));
  const daysText = s.days.length === 7 ? t('planning.sched.everyDay') : weekdays ? t('planning.sched.weekdays') : WEEK.filter((d) => s.days.includes(d)).map(shortDayName).join(', ');
  const toggleDay = (d: number) => set({ days: s.days.includes(d) ? s.days.filter((x) => x !== d) : [...s.days, d] });
  const daysChip = (
    <Chip label={t('routines.dialog.days')} text={daysText || '—'} items={[
      { label: t('planning.sched.everyDay'), checked: s.days.length === 7, onSelect: () => set({ days: [...WEEK] }) },
      { label: t('planning.sched.weekdays'), checked: weekdays, onSelect: () => set({ days: [...WEEKDAYS] }) },
      'separator',
      ...WEEK.map((d) => ({ label: shortDayName(d), checked: s.days.includes(d), onSelect: () => toggleDay(d) })),
    ]} />
  );
  const times = [...new Set([...TIMES, s.time])].sort();
  const timeChip = <Chip scroll label={t('routines.dialog.time')} text={timeName(s.time)} items={times.map((v) => ({ label: timeName(v), checked: v === s.time, current: v === s.time, onSelect: () => set({ time: v }) }))} />;
  const hourChip = (label: string, value: number, hours: number[], key: 'from' | 'to') => (
    <Chip scroll label={label} text={hourName(value)} items={hours.map((h) => ({ label: hourName(h), checked: h === value, current: h === value, onSelect: () => set({ [key]: h }) }))} />
  );
  const dayChip = (max: number) => <Chip scroll label={t('routines.dialog.dayOfMonth')} text={String(s.day)} items={range(1, max).map((d) => ({ label: String(d), checked: d === s.day, current: d === s.day, onSelect: () => set({ day: d }) }))} />;

  const cron = cronOfSentence(s);
  const problem = problemOf(s);
  const hint = hintOf(s);
  let next = '';
  if (cron) {
    try {
      const at = s.kind === 'once' ? new Date(onceAt(s)!) : new Cron(cron, { paused: true }).nextRun();
      if (at) next = t('planning.sched.nextRun', { date: at.toLocaleDateString(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric' }), time: clockTime(at.getTime()) });
    } catch { /* a cron the clock can't read: no next run to show */ }
  }
  const line = problem
    ? { text: problem === 'pickDay' ? t('routines.dialog.pickDay') : problem === 'cronBad' ? t('planning.sched.hint.cronFields') : t('planning.sched.problem.' + problem), bad: true }
    : hint ? { text: t('planning.sched.hint.' + hint, { day: s.day }), bad: false }
      : { text: next, bad: false };

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <Icon icon={Clock} size={16} className="shrink-0 text-muted" />
        <Chip label={t('routines.dialog.howOften')} text={t('planning.sched.' + s.kind)} items={SCHED_KINDS.map((k) => ({ label: t('planning.sched.' + k), checked: k === s.kind, onSelect: () => onChange(switchKind(s, k)) }))} />
        {s.kind === 'once' ? (
          <>
            {word('on')}
            <DateChip label={t('planning.sched.date')} value={s.date} onChange={(date) => set({ date })} />
            {word('at')}
            {timeChip}
          </>
        ) : s.kind === 'hourly' ? (
          <>
            {word('every')}
            <Chip label={t('planning.sched.every')} text={hoursName(s.every)} items={HOUR_STEPS.map((n) => ({ label: hoursName(n), checked: n === s.every, onSelect: () => set({ every: n }) }))} />
            {word('from')}
            {hourChip(t('planning.sched.from'), s.from, range(0, s.to), 'from')}
            {word('to')}
            {hourChip(t('planning.sched.to'), s.to, range(s.from, 23), 'to')}
            {word('at')}
            <Chip scroll label={t('routines.dialog.minutePast')} text={minuteName(s.minute)} items={range(0, 11).map((i) => i * 5).map((m) => ({ label: minuteName(m), checked: m === s.minute, onSelect: () => set({ minute: m }) }))} />
            {word('on')}
            {daysChip}
          </>
        ) : s.kind === 'daily' ? (
          <>{word('on')}{daysChip}{word('at')}{timeChip}</>
        ) : s.kind === 'weekly' ? (
          <>
            {word('on')}
            <Chip label={t('routines.dialog.days')} text={shortDayName(s.weekday)} items={WEEK.map((d) => ({ label: shortDayName(d), checked: d === s.weekday, onSelect: () => set({ weekday: d }) }))} />
            {word('at')}
            {timeChip}
          </>
        ) : s.kind === 'monthly' ? (
          <>{word('on')}{dayChip(31)}{word('at')}{timeChip}</>
        ) : s.kind === 'yearly' ? (
          <>
            {word('on')}
            <Chip scroll label={t('planning.sched.month')} text={monthName(s.month)} items={range(1, 12).map((m) => ({ label: monthName(m), checked: m === s.month, current: m === s.month, onSelect: () => set({ month: m }) }))} />
            {dayChip(daysIn(s.month))}
            {word('at')}
            {timeChip}
          </>
        ) : (
          <input
            value={s.cron}
            onChange={(e) => set({ cron: e.target.value })}
            maxLength={CRON_MAX}
            placeholder="0 18 * * 5"
            spellCheck={false}
            aria-label={t('routines.dialog.cron')}
            aria-invalid={!!problem}
            className={cn(CHIP, 'min-w-40 flex-1 font-mono placeholder:text-muted')}
          />
        )}
      </div>
      {line.text ? <span className={cn(FIELD_HINT, line.bad && 'text-danger')}>{line.text}</span> : null}
    </>
  );
}
