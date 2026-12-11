// Planning: every bot's routines on a calendar, a day, a week or a month at a time (plan.ts works out each routine's
// runs from its schedule, in its own time zone (else the computer's); what already ran and how it went comes from the computer). Each run is a chip: its state, its time, its routine and its bot;
// a chip opens the routine's editor. Beside the calendar, the next runs to come.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { Bot, Routine, RoutineRun } from '@appubot/protocol';
import { clockTime, intlLocale, routineScheduleText } from '@appubot/chat-core';
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Pause, Plus, X } from '../../components/ui/icons';
import { BotAvatar, Button, Icon, Tooltip, cn, isDialogOpen } from '../../components/ui';
import { PageFrame } from '../../components/layout/PageHeader';
import { SEGMENT_RECT, SEGMENT_TRACK_RECT } from '../../components/ui/Tabs';
import { radioTarget } from '../../components/ui/menuKeys';
import { byId, dismissToast, getState, pushToast, setState, ui, upsertBy, useStore } from '../../lib/store';
import { activeComputer, rpc } from '../../lib/gateway';
import { remember } from '../../lib/remembered';
import { useNow } from '../../lib/hooks';
import { onTurnDone } from '../../lib/events';
import { t as tr, useT } from '../../lib/i18n';
import { CreateCard, type CreateAt } from './PlanningCreate';
import { ClockBand, PlanError, PlanHero, PlanSkeleton, clockChangeIn } from './PlanningStates';
import { byHour, canCreateOn, dayStart, localZone, monthDays, nextDay, planDays, sameZone, upcoming, weekDays, type PlanRun } from './plan';

type View = 'day' | 'week' | 'month';
/** runs a day shows before "+N more" */
const CHIPS: Record<Exclude<View, 'day'>, number> = { week: 4, month: 3 };
/** at this window width and under, the header gets a back button */
const NARROW_PX = 720;
/** what the page shows, kept while the app runs */
let kept: { view: View; anchor: number | null } = { view: 'week', anchor: null };

/** a card's edge, and a day's: a 1px line inside the box */
const EDGE = 'shadow-[inset_0_0_0_1px_var(--ab-hairline)]';
const EDGE_SOFT = 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-hairline)_55%,transparent)]';
const EDGE_TODAY = 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-accent)_55%,transparent)]';
/** a row inside a card: a light fill under the pointer, the darker one pressed */
const ROW = 'outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_9%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]';

/** Escape closes the page, unless it is for a field, a menu, a list or a dialog */
function escapeCloses(e: KeyboardEvent): boolean {
  if (e.key !== 'Escape' || e.defaultPrevented || isDialogOpen() || window.innerWidth <= NARROW_PX) return false;
  const el = document.activeElement as HTMLElement | null;
  if (!el) return true;
  if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return false;
  return !el.closest('[role="menu"],[role="listbox"],[role="dialog"],[role="combobox"]');
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => window.innerWidth <= NARROW_PX);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth <= NARROW_PX);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return narrow;
}

const longDay = (day: number) => new Date(day).toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' });

/** when a run is: today or tomorrow at its time, else its day and time */
export function whenText(at: number, now: number): string {
  const day = dayStart(at);
  const today = dayStart(now);
  const time = clockTime(at);
  if (day === today) return `${tr('planning.today')} ${time}`;
  if (day === nextDay(today)) return `${tr('planning.tomorrow')} ${time}`;
  return `${new Date(at).toLocaleDateString(intlLocale(), { weekday: 'short', month: 'short', day: 'numeric' })} ${time}`;
}

/**
 * This device's time zone isn't the one some routines were made in (it moved, or the clock was changed): a notice
 * offers to move them to it, once per computer and zone. A one-off keeps its moment and isn't asked about.
 */
function useZoneMove(routines: readonly Routine[], loaded: boolean): void {
  const t = useT();
  const zone = localZone();
  const key = `zoneMove:${zone}`;
  const answered = useStore((s) => s.remembered[key] !== undefined);
  useEffect(() => {
    if (!loaded || !zone || answered) return;
    const stale = routines.filter((r) => r.once == null && r.timeZone && !sameZone(r.timeZone, zone));
    if (!stale.length) return;
    const from = activeComputer();
    const id = `zone-move:${from}`;
    const name = (z: string) => z.replaceAll('_', ' ');
    const move = async () => {
      remember(key, 'move', from);
      dismissToast(id);
      const done = await Promise.all(stale.map((r) => rpc('routines.update', { id: r.id, patch: { timeZone: zone } }).then(
        (saved) => { if (activeComputer() === from) setState((s) => ({ routines: upsertBy(s.routines, saved, byId) })); return true; },
        () => false,
      )));
      const moved = done.filter(Boolean).length;
      const failed = done.length - moved;
      pushToast(failed === 0 ? { title: t('planning.tz.moved', { count: moved }), level: 'success' }
        : moved ? { title: t('planning.tz.partly', { moved, failed }), level: 'warning' }
          : { title: t('planning.tz.failed'), level: 'error' });
    };
    if (getState().toasts.some((x) => x.id === id)) return;
    pushToast({
      id,
      title: t('planning.tz.title', { zone: name(zone) }),
      body: t('planning.tz.body', { from: name(stale[0]!.timeZone!) }),
      level: 'info',
      sticky: true,
      onClose: () => remember(key, 'keep', from),
      actions: [
        { label: t('planning.tz.keep'), onClick: () => { remember(key, 'keep', from); dismissToast(id); } },
        { label: t('planning.tz.move'), primary: true, onClick: () => void move() },
      ],
    });
  }, [loaded, zone, answered, routines, key, t]);
}

export function PlanningView() {
  const t = useT();
  const now = useNow(60_000);
  const routines = useStore((s) => s.routines);
  const bots = useStore((s) => s.bots);
  const timeZone = useStore((s) => s.system?.timeZone);
  const host = useStore((s) => s.system?.hostName);
  const narrow = useNarrow();
  const today = dayStart(now);
  const [view, setViewState] = useState<View>(kept.view);
  const [anchor, setAnchorState] = useState<number>(() => kept.anchor ?? today);
  const [creating, setCreating] = useState<CreateAt | null>(null);
  const setView = (v: View) => { kept = { ...kept, view: v }; setViewState(v); };
  const setAnchor = (d: number) => { kept = { ...kept, anchor: d }; setAnchorState(d); };

  const days = useMemo(() => (view === 'month' ? monthDays(anchor) : view === 'week' ? weekDays(anchor) : [anchor, nextDay(anchor)]), [view, anchor]);
  const history = useHistory(days, routines);
  const plan = useMemo(() => planDays(routines, days, { now, timeZone, history }), [routines, days, now, timeZone, history]);
  const next = useMemo(() => upcoming(routines, { now, timeZone }), [routines, now, timeZone]);
  const botOf = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const month = new Date(anchor).getMonth();
  const shown = days.slice(0, -1);
  const zone = localZone()?.replaceAll('_', ' ');

  // the routines are read again on open (and when the connection comes back); the first read ever shows grey cards
  const readBefore = useStore((s) => !!s.remembered['loaded:routines']);
  const connected = useStore((s) => s.conn === 'connected');
  const [answer, setAnswer] = useState<'ok' | 'failed' | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!connected) return;
    let alive = true;
    const from = activeComputer();
    rpc('routines.list', {}).then(
      (list) => { if (!alive || activeComputer() !== from) return; setState({ routines: list }); remember('loaded:routines', true, from); setAnswer('ok'); },
      () => { if (alive) setAnswer('failed'); },
    );
    return () => { alive = false; };
  }, [connected, tries]);
  useZoneMove(routines, answer === 'ok');
  const loading = !readBefore && answer !== 'ok' && answer !== 'failed';
  const failed = !readBefore && answer === 'failed';
  const empty = !loading && !failed && routines.length === 0;
  const clockDay = clockChangeIn(view === 'month' ? shown.filter((d) => new Date(d).getMonth() === month) : shown);

  // the title takes focus on open and after a jump; focus goes back to whatever opened the page when it closes
  const title = useRef<HTMLHeadingElement>(null);
  const focusTitle = () => title.current?.focus({ preventScroll: true });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    focusTitle();
    const onKey = (e: KeyboardEvent) => { if (escapeCloses(e)) { e.preventDefault(); ui.closePage(); } };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const step = (by: -1 | 1) => {
    if (view !== 'month') { setAnchor(nextDay(anchor, (view === 'week' ? 7 : 1) * by)); return; }
    const d = new Date(anchor);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + by);
    d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    setAnchor(d.getTime());
  };
  const showsToday = view === 'month'
    ? new Date(today).getMonth() === month && new Date(today).getFullYear() === new Date(anchor).getFullYear()
    : today >= days[0]! && today < days[days.length - 1]!;
  const goToday = () => { setAnchor(today); focusTitle(); };
  const openDay = (d: number) => { setView('day'); setAnchor(d); focusTitle(); };

  const range = view === 'month'
    ? new Date(anchor).toLocaleDateString(intlLocale(), { month: 'long', year: 'numeric' })
    : view === 'week'
      ? new Intl.DateTimeFormat(intlLocale(), { month: 'short', day: 'numeric', year: 'numeric' }).formatRange(new Date(days[0]!), new Date(days[6]!))
      : longDay(anchor);
  const unit = t(view === 'day' ? 'planning.day' : view === 'week' ? 'planning.week' : 'planning.month');

  return (
    <PageFrame
      title={narrow && host ? <>{t('planning.title')} <span className="font-normal text-muted">/ {host}</span></> : t('planning.title')}
      titleRef={title}
      className="planning-page"
      lead={narrow ? <Button size="icon-xs" variant="ghost" icon={ArrowLeft} aria-label={t('common.back')} className="no-drag -ms-2" onClick={() => ui.closePage()} /> : null}
      actions={zone ? <p className="truncate text-note text-muted">{t('planning.timesIn', { zone })}</p> : null}
    >
      <div className="@container flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]" aria-busy={loading}>
        {empty ? <PlanHero bots={bots} now={now} /> : (
        <div className="flex flex-col gap-4 px-6 pt-4 pb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1">
              <Tooltip label={`${t('planning.previous')} · ${unit}`}>
                <Button variant="ghost" size="icon-sm" icon={ChevronLeft} aria-label={`${t('planning.previous')} · ${unit}`} className="rtl:-scale-x-100" onClick={() => step(-1)} />
              </Tooltip>
              <button
                type="button"
                disabled={showsToday}
                onClick={goToday}
                className="ab-press ab-edge squircle no-drag inline-flex h-8 shrink-0 items-center rounded-[8px] bg-surface-2 px-3 text-ui font-semibold tracking-ui text-fg outline-none hover:bg-surface-3 active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] disabled:pointer-events-none disabled:opacity-40"
              >
                {t('planning.today')}
              </button>
              <Tooltip label={`${t('planning.next')} · ${unit}`}>
                <Button variant="ghost" size="icon-sm" icon={ChevronRight} aria-label={`${t('planning.next')} · ${unit}`} className="rtl:-scale-x-100" onClick={() => step(1)} />
              </Tooltip>
              <h2 className="ms-2 min-w-0 truncate text-copy font-medium whitespace-nowrap text-fg tabular-nums" aria-live="polite">{range}</h2>
            </div>
            <ViewSwitch
              label={t('planning.title')}
              value={view}
              onChange={setView}
              options={[{ value: 'day', label: t('planning.day') }, { value: 'week', label: t('planning.week') }, { value: 'month', label: t('planning.month') }]}
            />
          </div>
          {clockDay !== undefined && !failed ? <div className="-mt-1"><ClockBand day={clockDay} /></div> : null}
          {failed ? <PlanError onRetry={() => { setAnswer(null); setTries((n) => n + 1); }} /> : loading ? <PlanSkeleton view={view} /> : (
          <div className="grid items-start gap-4 @min-[1161px]:grid-cols-[minmax(0,1fr)_272px]">
            {view === 'day' ? (
              <DayList runs={plan.get(anchor) ?? []} botOf={botOf} onCreate={bots.length && canCreateOn(anchor, now) ? (at) => setCreating({ ...at, day: anchor }) : undefined} />
            ) : (
              <div className="flex min-w-0 flex-col gap-1">
                {view === 'month' ? (
                  <div className="grid grid-cols-7 gap-1 @max-[920px]:hidden" aria-hidden>
                    {shown.slice(0, 7).map((d) => (
                      <span key={d} className="truncate px-[7px] text-note text-muted">{new Date(d).toLocaleDateString(intlLocale(), { weekday: 'short' })}</span>
                    ))}
                  </div>
                ) : null}
                <div className="grid grid-cols-7 gap-1 @max-[920px]:grid-cols-1">
                  {shown.map((d) => {
                    const outside = view === 'month' && new Date(d).getMonth() !== month;
                    return (
                      <DayCard
                        key={d}
                        day={d}
                        runs={plan.get(d) ?? []}
                        botOf={botOf}
                        view={view}
                        today={d === today}
                        past={d < today}
                        outside={outside}
                        onOpen={() => openDay(d)}
                        onCreate={bots.length && !outside && canCreateOn(d, now) ? setCreating : undefined}
                        creating={creating?.day === d && creating.hour === undefined}
                      />
                    );
                  })}
                </div>
              </div>
            )}
            <Upcoming runs={next} botOf={botOf} now={now} />
          </div>
          )}
        </div>
        )}
      </div>
      {creating ? <CreateCard key={`${creating.day}:${creating.hour}:${creating.x}:${creating.y}`} at={creating} bots={bots} now={now} onClose={() => setCreating(null)} /> : null}
    </PageFrame>
  );
}

/** a click that lands on the card itself, not on one of its buttons */
const onEmpty = (e: { target: EventTarget }) => !(e.target as HTMLElement).closest('button');

/** Day, Week or Month: segments on a rounded track */
function ViewSwitch({ value, onChange, options, label }: { value: View; onChange: (v: View) => void; options: { value: View; label: string }[]; label: string }) {
  const group = useRef<HTMLDivElement>(null);
  // the chosen segment's pill: it slides to a new pick, and is put in place without sliding on first paint or a resize
  const [pill, setPill] = useState<{ left: number; width: number; slide: boolean } | null>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = group.current;
    if (!el) return;
    const place = (slide: boolean) => {
      const b = el.querySelector<HTMLElement>('[aria-checked="true"]');
      if (b) setPill({ left: b.offsetLeft, width: b.offsetWidth, slide });
    };
    place(placed.current);
    placed.current = true;
    let size = el.offsetWidth;
    const ro = new ResizeObserver(() => { if (el.offsetWidth !== size) { size = el.offsetWidth; place(false); } });
    ro.observe(el);
    return () => ro.disconnect();
  }, [value]);
  const onKey = (e: ReactKeyboardEvent) => {
    const next = radioTarget(e.key, options.findIndex((o) => o.value === value), options.length);
    if (next === null) return;
    e.preventDefault();
    onChange(options[next]!.value);
    group.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={group} role="radiogroup" aria-label={label} className={cn(SEGMENT_TRACK_RECT, 'relative gap-[3px] rounded-[8px] shadow-[inset_0_0_0_1px_var(--ab-hairline)]')} onKeyDown={onKey}>
      {pill ? (
        <span
          aria-hidden
          style={{ left: pill.left, width: pill.width }}
          className={cn('squircle absolute top-[3px] bottom-[3px] rounded-[6px] bg-surface shadow-lift dark:bg-[rgba(255,255,255,.07)]', pill.slide && 'transition-[left,width] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none')}
        />
      ) : null}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            className={cn(SEGMENT_RECT, 'h-7 rounded-[6px] px-3 text-[14px]', on ? 'text-fg' : 'text-muted hover:text-fg')}
            onClick={() => onChange(o.value)}
          >
            <span className="relative">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function DayCard({ day, runs, botOf, view, today, past, outside, onOpen, onCreate, creating }: {
  day: number; runs: PlanRun[]; botOf: Map<string, Bot>; view: 'week' | 'month'; today: boolean; past: boolean; outside: boolean; onOpen: () => void;
  /** set on a day that can take a new routine: a click on its empty space, a right-click or its + opens the card */
  onCreate?: (at: CreateAt) => void;
  creating: boolean;
}) {
  const t = useT();
  const cap = CHIPS[view];
  const extra = runs.length - cap;
  const date = new Date(day);
  return (
    <div
      aria-current={today ? 'date' : undefined}
      onClick={onCreate ? (e) => { if (onEmpty(e)) onCreate({ x: e.clientX, y: e.clientY, day }); } : undefined}
      onContextMenu={onCreate ? (e) => { e.preventDefault(); onCreate({ x: e.clientX, y: e.clientY, day }); } : undefined}
      className={cn(
        'group/day squircle relative flex min-w-0 flex-col gap-1 rounded-[12px] p-1.5',
        onCreate && 'cursor-pointer hover:shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)]',
        creating && 'shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_30%,transparent)]',
        view === 'week' ? 'min-h-48' : 'min-h-28',
        '@max-[920px]:min-h-0',
        '@max-[920px]:grid @max-[920px]:grid-cols-[80px_minmax(0,1fr)] @max-[920px]:items-start @max-[920px]:gap-1',
        outside && '@max-[920px]:hidden',
        !(creating) && (today ? EDGE_TODAY : outside ? EDGE_SOFT : EDGE),
        !past && !outside && 'bg-surface',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('planning.showDay', { day: longDay(day) })}
        className={cn('squircle flex h-8 w-full shrink-0 items-center gap-1.5 rounded-[6px] px-1.5 text-start text-lead', ROW)}
      >
        <span className={cn('text-muted', view === 'month' && 'hidden @max-[920px]:inline')}>{date.toLocaleDateString(intlLocale(), { weekday: 'short' })}</span>
        <span className={cn('tabular-nums', today ? 'font-semibold text-accent' : outside ? 'text-muted' : 'font-semibold text-fg')}>{date.getDate()}</span>
      </button>
      {onCreate ? (
        <Tooltip label={t('routines.new')}>
          <button
            type="button"
            aria-label={t('planning.create.on', { day: longDay(day) })}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onCreate({ x: r.right, y: r.top, day }); }}
            className={cn(
              'absolute end-1.5 top-1.5 grid size-6 place-items-center rounded-full text-muted opacity-0 outline-none transition-opacity duration-150 hover:bg-surface-2 hover:text-fg active:bg-surface-3 focus-visible:opacity-100 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] group-hover/day:opacity-100',
              creating && 'opacity-100',
            )}
          >
            <Icon icon={Plus} size={14} />
          </button>
        </Tooltip>
      ) : null}
      {runs.length ? (
        <div className="flex min-w-0 flex-col items-start gap-0.5">
          {runs.slice(0, cap).map((r) => <RunChip key={`${r.routine.id}:${r.at}`} run={r} bot={botOf.get(r.routine.botId)} tall={view === 'week'} />)}
          {extra > 0 ? (
            <button
              type="button"
              onClick={onOpen}
              aria-label={t('planning.showAll', { day: longDay(day), count: runs.length })}
              className={cn('squircle flex h-6 shrink-0 items-center rounded-[6px] px-2 text-start text-lead font-medium text-muted tabular-nums', ROW)}
            >
              {t('planning.more', { count: extra })}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const DAY_MS = 86_400_000;

/**
 * The runs kept on the computer for the days on screen (a day either side, for a clock that differs from this
 * window's), read again when the days or routines change (a run starting saves its routine), the connection comes back or
 * a reply finishes.
 */
function useHistory(days: readonly number[], routines: readonly unknown[]): RoutineRun[] {
  const connected = useStore((s) => s.conn === 'connected');
  const [runs, setRuns] = useState<RoutineRun[]>([]);
  const [tick, setTick] = useState(0);
  useEffect(() => onTurnDone(() => setTick((n) => n + 1)), []);
  const from = days[0]! - DAY_MS;
  const to = days[days.length - 1]! + 2 * DAY_MS;
  useEffect(() => {
    if (!connected || !routines.length || from > Date.now()) return;
    let alive = true;
    const on = activeComputer();
    rpc('routines.runs', { from, to }).then((list) => { if (alive && activeComputer() === on) setRuns(list); }, () => undefined);
    return () => { alive = false; };
  }, [connected, routines, from, to, tick]);
  return runs;
}

/** a run's state: a dot still to come or going, a pause mark for a routine that is off, a check or an X once it ran */
function StatusMark({ run }: { run: PlanRun }) {
  return (
    <span className="grid size-4 shrink-0 place-items-center" aria-hidden>
      {run.status === 'paused' ? <Icon icon={Pause} size={12} className="text-muted" />
        : run.status === 'completed' ? <Icon icon={Check} size={12} className="text-success" />
          : run.status === 'failed' ? <Icon icon={X} size={12} className="text-danger" />
            : <span className="size-2 rounded-full bg-accent" />}
    </span>
  );
}

const STATUS_KEY = { scheduled: 'planning.scheduled', paused: 'routines.row.paused', running: 'planning.running', completed: 'planning.completed', failed: 'planning.failed' } as const;
const statusText = (run: PlanRun) => tr(STATUS_KEY[run.status]);

/** A run in a day: a week's is its state, time and bot over its name; a month's one line. It opens the routine. */
function RunChip({ run, bot, tall }: { run: PlanRun; bot: Bot | undefined; tall: boolean }) {
  const name = run.routine.name;
  const time = clockTime(run.at);
  const paused = run.status === 'paused';
  return (
    <button
      type="button"
      onClick={() => ui.openModal({ kind: 'routine', routineId: run.routine.id })}
      aria-label={`${name}, ${time}, ${statusText(run)}`}
      className={cn(
        'squircle flex min-h-7 w-full min-w-0 shrink-0 rounded-[6px] px-1.5 py-1 text-start text-ui',
        tall ? 'flex-col gap-0.5' : 'items-center gap-1',
        paused
          ? 'opacity-60 outline-1 -outline-offset-1 outline-dashed outline-[var(--ab-hairline)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]'
          : run.status === 'failed'
            ? 'bg-danger-soft hover:bg-[color-mix(in_srgb,var(--ab-danger)_22%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-danger)_28%,transparent)]'
            : 'bg-surface hover:bg-[color-mix(in_srgb,var(--ab-fg)_5%,var(--ab-surface))] active:bg-[color-mix(in_srgb,var(--ab-fg)_9%,var(--ab-surface))]',
        'focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] focus-visible:outline-none',
      )}
    >
      <span className="flex w-full min-w-0 items-center gap-1">
        <StatusMark run={run} />
        <span className="shrink-0 text-muted tabular-nums">{time}</span>
        {tall ? (
          <>
            <span className="flex-1" />
            {bot ? <BotAvatar bot={bot} size={16} still /> : null}
          </>
        ) : <span className={cn('min-w-0 flex-1 truncate', run.status === 'completed' ? 'text-muted' : 'text-fg')}>{name}</span>}
      </span>
      {tall ? <span className={cn('line-clamp-2 leading-[1.3] break-words', run.status === 'completed' ? 'text-muted' : 'text-fg')}>{name}</span> : null}
    </button>
  );
}

/** A day by the hour: only the hours that have runs. */
function DayList({ runs, botOf, onCreate }: { runs: PlanRun[]; botOf: Map<string, Bot>; onCreate?: (at: Omit<CreateAt, 'day'>) => void }) {
  const t = useT();
  const hours = byHour(runs);
  const add = onCreate ? (
    <button
      type="button"
      onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onCreate({ x: r.right, y: r.top }); }}
      className="squircle ab-press mt-1 inline-flex h-8 w-fit items-center gap-1.5 rounded-[8px] px-2.5 text-ui font-semibold text-fg-2 outline-none hover:bg-surface-2 hover:text-fg active:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
    >
      <Icon icon={Plus} size={15} />
      {t('routines.new')}
    </button>
  ) : null;
  // a click or right-click on the view's empty space makes a routine there: at the hour of the row it lands on
  const at = (e: { clientX: number; clientY: number; target: EventTarget }) => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('[data-hour]')?.dataset.hour;
    onCreate?.({ x: e.clientX, y: e.clientY, ...(h === undefined ? {} : { hour: Number(h) }) });
  };
  const space = onCreate ? {
    onClick: (e: ReactMouseEvent) => { if (onEmpty(e)) at(e); },
    onContextMenu: (e: ReactMouseEvent) => { e.preventDefault(); at(e); },
  } : {};
  if (!hours.length) return <div {...space} className={cn('flex flex-col items-start', onCreate && 'cursor-pointer')}><p className="py-2 text-ui text-muted">{t('planning.empty')}</p>{add}</div>;
  return (
    <div {...space} className={cn('flex min-w-0 flex-col', onCreate && 'cursor-pointer')}>
      {hours.map(([h, list]) => (
        <section
          key={h}
          data-hour={new Date(h).getHours()}
          className="grid grid-cols-[64px_minmax(0,1fr)] gap-2 pt-2 pb-1 hairline-t"
        >
          <span className="pt-2 text-note font-medium text-muted tabular-nums">{new Date(h).toLocaleTimeString(intlLocale(), { hour: 'numeric' })}</span>
          <ul className="flex min-w-0 flex-col gap-0.5">
            {list.map((r) => <Entry key={`${r.routine.id}:${r.at}`} run={r} bot={botOf.get(r.routine.botId)} when={clockTime(r.at)} />)}
          </ul>
        </section>
      ))}
      {add}
    </div>
  );
}

/** The next runs to come, in every view. */
function Upcoming({ runs, botOf, now }: { runs: PlanRun[]; botOf: Map<string, Bot>; now: number }) {
  const t = useT();
  return (
    <section aria-label={t('planning.upcoming')} className={cn('squircle flex min-w-0 flex-col gap-2 rounded-[12px] p-3', EDGE)}>
      <h3 className="text-ui font-medium text-muted">{t('planning.upcoming')}</h3>
      {runs.length ? (
        <ul className="flex min-w-0 flex-col gap-0.5">
          {runs.map((r) => <Entry key={`${r.routine.id}:${r.at}`} run={r} bot={botOf.get(r.routine.botId)} when={whenText(r.at, now)} />)}
        </ul>
      ) : <p className="text-ui text-muted">{t('planning.empty')}</p>}
    </section>
  );
}

/** A run as a row: its state, its routine over when, how often and its state; its bot opens the bot's chat. */
function Entry({ run, bot, when }: { run: PlanRun; bot: Bot | undefined; when: string }) {
  const t = useT();
  const r = run.routine;
  const meta = [when, routineScheduleText(r), statusText(run)].join(' · ');
  return (
    <li className={cn('flex min-w-0 items-center gap-1', run.status === 'paused' && 'opacity-60')}>
      <button
        type="button"
        onClick={() => ui.openModal({ kind: 'routine', routineId: r.id })}
        aria-label={t('planning.openRoutine', { name: r.name })}
        className={cn('squircle flex min-w-0 flex-1 items-start gap-2 rounded-[8px] px-2 py-1.5 text-start', ROW)}
      >
        <span className="mt-0.5"><StatusMark run={run} /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-copy text-fg">{r.name}</span>
          <span className={cn('truncate text-ui', run.status === 'failed' ? 'text-danger' : 'text-muted')}>{meta}</span>
        </span>
      </button>
      {bot ? (
        <Tooltip label={bot.name}>
          <button
            type="button"
            onClick={() => ui.selectBot(bot.id)}
            aria-label={t('planning.openChat', { name: bot.name })}
            className="grid size-8 shrink-0 place-items-center rounded-full outline-none hover:bg-surface-2 active:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
          >
            <BotAvatar bot={bot} size={24} still />
          </button>
        </Tooltip>
      ) : null}
    </li>
  );
}
