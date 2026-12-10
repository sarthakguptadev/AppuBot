// Planning: every bot's routines on a calendar, a month or a week at a time (plan.ts works out their runs from their
// schedules, in the computer's own time zone). Each run is a chip in its bot's colour; a routine that runs all day is
// one chip. A day picked shows its agenda beside the calendar: each run's time, bot and routine, with Edit (the routine
// editor) and Run now.
import { useMemo, useState } from 'react';
import type { Bot, Routine } from '@appubot/protocol';
import { clockTime, cronToHuman, intlLocale } from '@appubot/chat-core';
import { Calendar, ChevronLeft, ChevronRight, Pencil, Play, Repeat } from '../../components/ui/icons';
import { BotAvatar, Button, EmptyState, Icon, ROW_HOVER, ROW_ON, SettingsSegmented, Tooltip, cn } from '../../components/ui';
import { PageHeader } from '../../components/layout/PageHeader';
import { ui, useStore } from '../../lib/store';
import { useNow } from '../../lib/hooks';
import { useT } from '../../lib/i18n';
import { runRoutineNow } from '../routines/RoutinesPanel';
import { dayStart, monthDays, nextDay, planDays, weekDays, type PlanItem } from './plan';

type Mode = 'month' | 'week';
/** chips a month's day shows before "+n" */
const CHIPS = 3;
/** what the page shows, kept while the app runs */
let kept: { mode: Mode; day: number | null } = { mode: 'month', day: null };

/** the first day of the week where the app's language is used (Monday where it can't tell) */
function weekStart(): number {
  try {
    const loc = new Intl.Locale(intlLocale() ?? navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    return first ? first % 7 : 1;
  } catch {
    return 1;
  }
}

/** a bot's colour as a chip's fill: light enough for the text on it, in either look */
const tint = (color: string | undefined, pct: number) => `color-mix(in srgb, ${color ?? 'var(--ab-fg)'} ${pct}%, transparent)`;

export function PlanningView() {
  const t = useT();
  const now = useNow(60_000);
  const routines = useStore((s) => s.routines);
  const bots = useStore((s) => s.bots);
  const timeZone = useStore((s) => s.system?.timeZone);
  const [mode, setModeState] = useState<Mode>(kept.mode);
  const [picked, setPicked] = useState<number>(() => kept.day ?? dayStart(Date.now()));
  const setMode = (m: Mode) => { kept = { ...kept, mode: m }; setModeState(m); };
  const pick = (d: number) => { kept = { ...kept, day: d }; setPicked(d); };
  const start = useMemo(weekStart, []);
  const days = useMemo(() => (mode === 'month' ? monthDays(picked, start) : weekDays(picked, start)), [mode, picked, start]);
  const plan = useMemo(() => planDays(routines, days, { now, timeZone }), [routines, days, now, timeZone]);
  const botOf = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const today = dayStart(now);
  const month = new Date(picked).getMonth();

  const step = (by: -1 | 1) => {
    if (mode === 'week') { pick(nextDay(picked, 7 * by)); return; }
    const d = new Date(picked);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + by);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    pick(d.getTime());
  };
  const title = mode === 'month'
    ? new Date(picked).toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })
    : new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric', year: 'numeric' }).formatRange(new Date(days[0]!), new Date(days[6]!));
  const shown = days.slice(0, -1);
  const weekdays = shown.slice(0, 7).map((d) => new Date(d).toLocaleDateString(intlLocale(), { weekday: 'short' }));

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <PageHeader icon={Calendar} title={t('planning.title')} />
      <div className="mx-auto flex min-h-0 w-full max-w-[1180px] flex-1 flex-col px-6">
        <div className="flex shrink-0 items-center gap-2 pb-3">
          <Tooltip label={t('planning.previous')}>
            <Button variant="ghost" size="icon-sm" icon={ChevronLeft} aria-label={t('planning.previous')} onClick={() => step(-1)} />
          </Tooltip>
          <Tooltip label={t('planning.next')}>
            <Button variant="ghost" size="icon-sm" icon={ChevronRight} aria-label={t('planning.next')} onClick={() => step(1)} />
          </Tooltip>
          <h2 className="min-w-0 truncate px-1 text-lead font-semibold text-fg" aria-live="polite">{title}</h2>
          <Button variant="secondary" size="sm" onClick={() => pick(today)} disabled={picked === today} className="ms-1">{t('planning.today')}</Button>
          <span className="flex-1" />
          <SettingsSegmented label={t('planning.title')} value={mode} onChange={setMode} options={[{ value: 'month', label: t('planning.month') }, { value: 'week', label: t('planning.week') }]} />
        </div>
        <div className="flex min-h-0 flex-1 gap-5 pb-5">
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="grid shrink-0 grid-cols-7 gap-1 pb-1">
              {weekdays.map((w, i) => {
                const d = shown[i]!;
                return (
                  <div key={i} className="truncate px-2 text-note font-medium text-muted/80">
                    {w}{mode === 'week' ? <span className={cn('ms-1.5 tabular-nums', d === today ? 'text-fg' : '')}>{new Date(d).getDate()}</span> : null}
                  </div>
                );
              })}
            </div>
            <div className={cn('grid min-h-0 flex-1 grid-cols-7 gap-1', mode === 'month' ? 'grid-rows-6' : 'grid-rows-1')}>
              {shown.map((d) => (
                <DayCell
                  key={d}
                  day={d}
                  items={plan.get(d) ?? []}
                  botOf={botOf}
                  week={mode === 'week'}
                  today={d === today}
                  past={d < today}
                  outside={mode === 'month' && new Date(d).getMonth() !== month}
                  on={d === picked}
                  onPick={() => pick(d)}
                />
              ))}
            </div>
          </div>
          <Agenda day={picked} items={plan.get(picked) ?? []} botOf={botOf} today={today} />
        </div>
      </div>
    </div>
  );
}

function DayCell({ day, items, botOf, week, today, past, outside, on, onPick }: {
  day: number; items: PlanItem[]; botOf: Map<string, Bot>; week: boolean; today: boolean; past: boolean; outside: boolean; on: boolean; onPick: () => void;
}) {
  const label = new Date(day).toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' });
  const chips = week ? items : items.slice(0, CHIPS);
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={on}
      aria-label={label}
      className={cn(
        '@container squircle flex min-h-0 min-w-0 flex-col gap-0.5 overflow-hidden rounded-[12px] p-1.5 text-start outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]',
        on ? ROW_ON : ROW_HOVER,
        'active:bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]',
      )}
    >
      {week ? null : (
        <span className={cn('grid size-6 shrink-0 place-items-center rounded-full text-note tabular-nums', today ? 'bg-fg font-semibold text-[var(--ab-content)]' : outside || past ? 'text-muted/60' : 'text-fg-2')}>
          {new Date(day).getDate()}
        </span>
      )}
      {chips.map((i) => <Chip key={i.routine.id} item={i} bot={botOf.get(i.routine.botId)} tall={week} />)}
      {!week && items.length > CHIPS ? <span className="px-1.5 text-note text-muted tabular-nums">+{items.length - CHIPS}</span> : null}
    </button>
  );
}

/**
 * A routine's run in a day, on its bot's colour: a month's chip is its name, with its time where the day is wide enough;
 * a week's is its time, its name and its bot's.
 */
function Chip({ item, bot, tall }: { item: PlanItem; bot: Bot | undefined; tall: boolean }) {
  const name = item.routine.name;
  const time = item.frequent ? <Icon icon={Repeat} size={11} className="shrink-0 text-fg-2" /> : <span className="shrink-0 text-[11px] tabular-nums text-fg-2">{clockTime(item.runs[0]!)}</span>;
  return (
    <span
      title={bot ? `${bot.name} · ${name}` : name}
      className={cn('flex min-w-0 shrink-0 rounded-[7px] px-1.5 text-fg', tall ? 'flex-col gap-0.5 py-1.5' : 'h-[22px] items-center gap-1.5')}
      style={{ backgroundColor: tint(bot?.color, 20) }}
    >
      {tall ? (
        <>
          <span className="flex items-center gap-1">{time}</span>
          <span className="line-clamp-2 text-note leading-[1.25] font-medium break-words">{name}</span>
          {bot ? <span className="min-w-0 truncate text-[11px] text-fg-2">{bot.name}</span> : null}
        </>
      ) : (
        <>
          <span className="min-w-0 flex-1 truncate text-note font-medium">{name}</span>
          <span className="hidden shrink-0 @min-[168px]:inline-flex">{time}</span>
        </>
      )}
    </span>
  );
}

/** The picked day's runs, in order: when, which bot, what; Edit and Run now. */
function Agenda({ day, items, botOf, today }: { day: number; items: PlanItem[]; botOf: Map<string, Bot>; today: number }) {
  const t = useT();
  const heading = day === today ? t('planning.today') : new Date(day).toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' });
  return (
    <aside aria-label={heading} className="flex w-[300px] shrink-0 flex-col overflow-y-auto">
      <h3 className="px-2.5 pb-2 text-copy font-semibold text-fg">{heading}</h3>
      {items.length ? (
        <ul className="flex flex-col gap-0.5">
          {items.map((i) => <AgendaRow key={i.routine.id} item={i} bot={botOf.get(i.routine.botId)} />)}
        </ul>
      ) : <EmptyState icon={Calendar} title={t('planning.empty')} className="py-16" />}
    </aside>
  );
}

function AgendaRow({ item, bot }: { item: PlanItem; bot: Bot | undefined }) {
  const t = useT();
  const r: Routine = item.routine;
  const human = cronToHuman(r.schedule);
  const when = item.frequent ? `${clockTime(item.runs[0]!)} – ${clockTime(item.last)}` : item.runs.map(clockTime).join(', ');
  return (
    <li className={cn('group squircle flex items-start gap-2.5 rounded-row px-2.5 py-2', ROW_HOVER)}>
      <span className="mt-0.5 shrink-0"><BotAvatar bot={bot} size={22} still /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-copy font-medium text-fg">{r.name}</span>
        <span className="block truncate text-note text-muted">{bot ? `${bot.name} · ` : ''}<span className="tabular-nums">{when}</span></span>
        {item.frequent && human !== r.schedule.trim() ? <span className="block truncate text-note text-muted">{human}</span> : null}
      </span>
      <span className="flex shrink-0 items-center gap-0.5">
        <Tooltip label={t('routines.row.edit')}>
          <Button variant="ghost" size="icon-xs" icon={Pencil} aria-label={t('routines.row.edit')} onClick={() => ui.openModal({ kind: 'routine', routineId: r.id })} />
        </Tooltip>
        <Tooltip label={t('routines.row.runNow')}>
          <Button variant="ghost" size="icon-xs" icon={Play} aria-label={t('routines.row.runNow')} onClick={() => void runRoutineNow(r)} />
        </Tooltip>
      </span>
    </li>
  );
}
