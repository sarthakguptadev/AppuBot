// A routine's schedule as one line that reads as a sentence (Weekly on Sat at 4:00 PM): each part a chip with its
// choices, then one line below with the next run, a hint or what is wrong. The state behind it is scheduleSentence.ts.
// The older fields below (SchedState) are the workflow trigger's.
import { Cron } from 'croner';
import { clockTime, cronToSpec, intlLocale, parseTimeValue, shortDayName, specToCron, timeValue, type ScheduleSpec } from '@appubot/chat-core';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import './schedule.css';
import { Button, FIELD_HINT, Icon, Menu, Popover, cn, type MenuItems } from '../../components/ui';
import { AlarmClock, ChevronLeft, ChevronRight } from '../../components/ui/icons';
import { CHIP, DayChip, DaysChip, HoursChip, TimeChip } from './scheduleParts';
import { useT } from '../../lib/i18n';
import { CRON_MAX, SCHED_KINDS, WEEK, cronOfSentence, hourlyMinute, dateValue, daysIn, hintOf, onceAt, problemOf, switchKind, type Sentence } from './scheduleSentence';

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

function Chip({ label, text, items, scroll }: { label: string; text: string; items: MenuItems; scroll?: boolean }) {
  return (
    <Menu
      align="start"
      label={label}
      scrollAfter={scroll ? 10 : 8}
      items={items}
      trigger={(p) => <button {...p} type="button" aria-label={label + ': ' + text} className={CHIP}><span className="min-w-0 truncate">{text}</span></button>}
    />
  );
}

const monthName = (m: number) => new Date(2000, m - 1, 1).toLocaleDateString(intlLocale(), { month: 'short' });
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
      <button ref={anchor} type="button" aria-label={label + ': ' + text} aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen((o) => !o)} className={CHIP}><span className="min-w-0 truncate">{text}</span></button>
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

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** How often and when, as one sentence; `onChange` gets the whole schedule. */
/** the steps the sentence tightens through when it runs out of room */
const FITS = ['roomy', 'snug', 'tight', 'minimal'] as const;
/** whether the sentence fits its line: its last part inside the row, and no chip cutting its text short */
function fits(row: HTMLElement): boolean {
  const chips = row.querySelector<HTMLElement>('.sched-chips');
  const last = chips?.lastElementChild;
  if (chips && last && last.getBoundingClientRect().right > chips.getBoundingClientRect().right + 0.5) return false;
  return [...row.querySelectorAll<HTMLElement>('.sched-chip')].every((c) => {
    const text = c.querySelector<HTMLElement>('span') ?? c;
    return text.scrollWidth <= text.clientWidth + 0.5;
  });
}

/** How often and when, as one sentence; `onChange` gets the whole schedule. */
export function SchedulePicker({ value: s, onChange }: { value: Sentence; onChange: (s: Sentence) => void }) {
  const t = useT();
  const set = (p: Partial<Sentence>) => onChange({ ...s, ...p });
  const row = useRef<HTMLDivElement>(null);
  // the sentence is measured after each change and as its row resizes, and takes the roomiest step that fits
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      width = el.clientWidth;
      for (const f of FITS) { el.dataset.fit = f; if (fits(el)) break; }
    };
    fit();
    const ro = new ResizeObserver(() => { if (el.clientWidth !== width) fit(); });
    ro.observe(el);
    return () => ro.disconnect();
  });
  const phrase = (k: string, chip: ReactNode, o: { flex?: boolean; optional?: boolean } = {}) => (
    <span className="sched-phrase" data-flex={o.flex ? '' : undefined}>
      <span className="sched-word" data-optional={o.optional ? '' : undefined}>{t('planning.sched.' + k)}</span>
      {chip}
    </span>
  );
  const daysChip = <DaysChip label={t('routines.dialog.days')} days={s.days} onChange={(days) => set({ days })} />;
  const timeChip = <TimeChip label={t('routines.dialog.time')} value={s.time} onChange={(time) => set({ time })} />;
  const dayChip = (max: number) => <Chip scroll label={t('routines.dialog.dayOfMonth')} text={String(s.day)} items={range(1, max).map((d) => ({ label: String(d), checked: d === s.day, current: d === s.day, onSelect: () => set({ day: d }) }))} />;
  const kindText = s.kind === 'hourly' && s.every > 1 ? t('planning.sched.everyShort', { hours: s.every }) : t('planning.sched.' + s.kind);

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
      <div ref={row} className="sched-row" data-fit="roomy">
        <span className="sched-icon" aria-hidden><Icon icon={AlarmClock} size={16} /></span>
        <span className="sched-chips">
          <Chip label={t('routines.dialog.howOften')} text={kindText} items={SCHED_KINDS.map((k) => ({ label: t('planning.sched.' + k), checked: k === s.kind, onSelect: () => onChange(switchKind(s, k)) }))} />
          {s.kind === 'once' ? (
            <>
              {phrase('on', <DateChip label={t('planning.sched.date')} value={s.date} onChange={(date) => set({ date })} />, { flex: true })}
              {phrase('at', timeChip)}
            </>
          ) : s.kind === 'hourly' ? (
            <>
              {phrase('on', daysChip, { flex: true, optional: true })}
              <HoursChip
                label={t('planning.sched.hours')}
                window={s.window}
                every={s.every}
                minute={hourlyMinute(s)}
                onWindow={(window) => set({ window })}
                onEvery={(every) => set({ every })}
              />
            </>
          ) : s.kind === 'daily' ? (
            <>{phrase('on', daysChip, { flex: true })}{phrase('at', timeChip)}</>
          ) : s.kind === 'weekly' ? (
            <>
              {phrase('on', <DayChip label={t('routines.dialog.days')} day={s.weekday} onChange={(weekday) => set({ weekday })} />, { flex: true })}
              {phrase('at', timeChip)}
            </>
          ) : s.kind === 'monthly' ? (
            <>{phrase('on', dayChip(31), { flex: true })}{phrase('at', timeChip)}</>
          ) : s.kind === 'yearly' ? (
            <>
              {phrase('on', <>
                <Chip scroll label={t('planning.sched.month')} text={monthName(s.month)} items={range(1, 12).map((m) => ({ label: monthName(m), checked: m === s.month, current: m === s.month, onSelect: () => set({ month: m }) }))} />
                {dayChip(daysIn(s.month))}
              </>, { flex: true })}
              {phrase('at', timeChip)}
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
              className={cn(CHIP, 'min-w-0 max-w-[220px] flex-[1_1_180px] font-mono placeholder:text-muted')}
            />
          )}
        </span>
      </div>
      {line.text ? <span className={cn(FIELD_HINT, 'ps-2', line.bad && 'text-danger')}>{line.text}</span> : null}
    </>
  );
}
