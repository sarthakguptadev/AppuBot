// Planning: every bot's routines on a calendar, a day, a week or a month at a time (plan.ts works out each routine's
// runs from its schedule, in its own time zone (else the computer's); what already ran and how it went comes from the computer). Each run is a chip: its state, its time, its routine and its bot;
// a chip opens the routine's editor. Beside the calendar, the next runs to come.
// The app has a top bar for the steps and the views; the web has one row over the calendar for them and the range.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { Bot, Routine, RoutineRun } from '@appubot/protocol';
import { clockTime, intlLocale, routineScheduleText } from '@appubot/chat-core';
import { Check, ChevronLeft, ChevronRight, Pause, Plus, X } from '../../components/ui/icons';
import { BotAvatar, Icon, Tooltip, cn } from '../../components/ui';
import { escapeClosesPage } from '../../components/layout/pageEscape';
import { leavePage } from '../../components/layout/chatNav';
import { PageFrame, PageHistoryNav } from '../../components/layout/PageHeader';
import { useStartRead } from '../../components/layout/StartScreen';
import { SEGMENT, SEGMENT_SIZE, SEGMENT_TRACK, SegmentChip } from '../../components/ui/Tabs';
import { radioTarget } from '../../components/ui/menuKeys';
import { byId, dismissToast, pushToast, setState, toastIsUp, ui, upsertBy, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { activeComputer, rpc } from '../../lib/gateway';
import { remember } from '../../lib/remembered';
import { useNow } from '../../lib/hooks';
import { IS_WEB } from '../../lib/platform';
import { onTurnDone } from '../../lib/events';
import { t as tr, useT } from '../../lib/i18n';
import { CreateCard, type CreateAt } from './PlanningCreate';
import { ClockBand, PlanError, PlanSkeleton, PlanStart, clockChangeIn } from './PlanningStates';
import { byHour, canCreateOn, dayStart, localZone, monthDays, nextDay, planDays, sameZone, upcoming, weekDays, type PlanRun } from './plan';
import { NOWHERE } from '../../lib/said';

type View = 'day' | 'week' | 'month';
/** runs a day shows before "+N more" */
const CHIPS: Record<Exclude<View, 'day'>, number> = { week: 4, month: 3 };
/** at this window width and under, the header gets a back button */
const NARROW_PX = 720;
/** what the page shows, kept while the app runs */
let kept: { view: View; anchor: number | null } = { view: 'month', anchor: null };

/** a row inside a card: a light fill under the pointer, the darker one pressed */
const ROW = 'plan-row';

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
      if (!failed) pushDone({ title: t('planning.tz.moved', { count: moved }), level: 'success' });
      else {
        pushToast(moved ? { title: t('planning.tz.partly', { moved, failed }), level: 'warning' }
          : { title: t('planning.tz.failed'), level: 'error' });
      }
    };
    if (toastIsUp(id)) return;
    pushToast({
      id,
      from: NOWHERE,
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
  useStartRead('planning', !loading);
  const failed = !readBefore && answer === 'failed';
  const empty = !loading && !failed && routines.length === 0;
  const clockDay = clockChangeIn(view === 'month' ? shown.filter((d) => new Date(d).getMonth() === month) : shown);

  // the title takes focus on open and after a jump; focus goes back to whatever opened the page when it closes
  const title = useRef<HTMLHeadingElement>(null);
  const focusTitle = () => title.current?.focus({ preventScroll: true });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    focusTitle();
    const onKey = (e: KeyboardEvent) => { if (escapeClosesPage(e)) { e.preventDefault(); leavePage(); } };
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
  const previous = (
    <Tooltip label={`${t('planning.previous')} · ${unit}`} side="bottom">
      <button type="button" aria-label={`${t('planning.previous')} · ${unit}`} onClick={() => step(-1)} className="page-top-icon" data-rtl-mirror><Icon icon={ChevronLeft} size={17} /></button>
    </Tooltip>
  );
  const following = (
    <Tooltip label={`${t('planning.next')} · ${unit}`} side="bottom">
      <button type="button" aria-label={`${t('planning.next')} · ${unit}`} onClick={() => step(1)} className="page-top-icon" data-rtl-mirror><Icon icon={ChevronRight} size={17} /></button>
    </Tooltip>
  );
  const toToday = <button type="button" disabled={showsToday} onClick={goToday} className="page-top-btn">{t('planning.today')}</button>;
  const views: { value: View; label: string }[] = [{ value: 'day', label: t('planning.day') }, { value: 'week', label: t('planning.week') }, { value: 'month', label: t('planning.month') }];
  const heading = <h2 className="plan-range" aria-live="polite">{range}</h2>;
  // on the web one row over the calendar holds it all: the range, then the steps with Today between them, and the views
  const row = !IS_WEB ? null : empty ? {} : {
    tabs: zone ? <Tooltip label={t('planning.timesIn', { zone })} side="bottom">{heading}</Tooltip> : heading,
    actions: (
      <>
        <div className="plan-steps">{previous}{toToday}{following}</div>
        <ViewSegments label={t('planning.title')} value={view} onChange={setView} options={views} />
      </>
    ),
  };

  return (
    <PageFrame
      title={narrow && host ? <>{t('planning.title')} <span className="font-normal text-muted">/ {host}</span></> : t('planning.title')}
      titleRef={title}
      titleHidden={IS_WEB}
      bare={IS_WEB}
      className="planning-page"
      computer
      lead={(
        <>
          <PageHistoryNav />
          {empty ? null : (
            <div className="page-top-nav no-drag">
              {previous}
              {following}
            </div>
          )}
        </>
      )}
      tabs={row ? row.tabs : empty ? undefined : (
        <ViewTabs
          label={t('planning.title')}
          value={view}
          onChange={setView}
          options={views}
        />
      )}
      actions={row ? row.actions : (
        <>
          {narrow && host && !empty ? <p className="plan-zone">{host}</p> : null}
          {zone ? <p className="plan-zone">{t('planning.timesIn', { zone })}</p> : null}
          {zone && !empty ? <span className="plan-top-sep" /> : null}
          {empty ? null : toToday}
        </>
      )}
    >
      {empty ? <PlanStart bots={bots} /> : (
      <div className="plan-body @container flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]" aria-busy={loading}>
        <div className={cn('flex flex-col gap-4 px-6 pb-6', row ? 'pt-2' : 'pt-5')}>
          {row ? null : heading}
          {clockDay !== undefined && !failed ? <ClockBand day={clockDay} /> : null}
          {failed ? <PlanError onRetry={() => { setAnswer(null); setTries((n) => n + 1); }} /> : loading ? <PlanSkeleton view={view} /> : (
          <div className="grid items-start gap-4 @min-[1161px]:grid-cols-[minmax(0,1fr)_288px]">
            {view === 'day' ? (
              <DayList runs={plan.get(anchor) ?? []} botOf={botOf} onCreate={bots.length && canCreateOn(anchor, now) ? (at) => setCreating({ ...at, day: anchor }) : undefined} />
            ) : (
              <div className="flex min-w-0 flex-col gap-1.5">
                {view === 'month' ? (
                  <div className="grid grid-cols-7 gap-1.5 plan-list:hidden" aria-hidden>
                    {shown.slice(0, 7).map((d) => (
                      <span key={d} className="plan-weekday">{new Date(d).toLocaleDateString(intlLocale(), { weekday: 'short' })}</span>
                    ))}
                  </div>
                ) : null}
                <div className="grid grid-cols-7 gap-1.5 plan-list:grid-cols-1">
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
      </div>
      )}
      {creating ? <CreateCard key={`${creating.day}:${creating.hour}:${creating.x}:${creating.y}`} at={creating} bots={bots} now={now} onClose={() => setCreating(null)} /> : null}
    </PageFrame>
  );
}

/** a click that lands on the card itself, not on one of its buttons */
const onEmpty = (e: { target: EventTarget }) => !(e.target as HTMLElement).closest('button');

/**
 * Day, Week or Month: tabs in the header. The picked one has no fill of its own: the shape under it (the page's colour,
 * a hairline round its top and a curved foot each side) joins it to the page and slides to the tab picked, its trailing
 * edge a beat behind.
 */
function ViewTabs({ value, onChange, options, label }: { value: View; onChange: (v: View) => void; options: { value: View; label: string }[]; label: string }) {
  const row = useRef<HTMLDivElement>(null);
  const shape = useRef<HTMLSpanElement>(null);
  const last = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = row.current, el = shape.current;
    if (!box || !el) return;
    const place = (slide: boolean) => {
      const tab = box.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!tab) return;
      const r = box.getBoundingClientRect(), b = tab.getBoundingClientRect();
      const left = b.left - r.left;
      const prev = last.current;
      const moving = slide && prev !== null && prev !== left;
      el.style.setProperty('--plan-shape-start-delay', moving && left > prev ? '70ms' : '0ms');
      el.style.setProperty('--plan-shape-end-delay', moving && left < prev ? '70ms' : '0ms');
      if (!moving) el.dataset.instant = '';
      el.style.left = `${left}px`;
      el.style.right = `${r.right - b.right}px`;
      el.style.top = `${b.top - r.top}px`;
      el.style.height = `${r.bottom - b.top}px`;
      delete el.dataset.hidden;
      if (!moving) { void el.offsetWidth; delete el.dataset.instant; }
      last.current = left;
    };
    place(true);
    let size = `${box.offsetWidth}x${box.offsetHeight}`;
    const ro = new ResizeObserver(() => { const now = `${box.offsetWidth}x${box.offsetHeight}`; if (now !== size) { size = now; place(false); } });
    ro.observe(box);
    return () => ro.disconnect();
  }, [value]);
  const onKey = (e: ReactKeyboardEvent) => {
    const next = radioTarget(e.key, options.findIndex((o) => o.value === value), options.length);
    if (next === null) return;
    e.preventDefault();
    onChange(options[next]!.value);
    row.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={row} role="tablist" aria-label={label} className="plan-tabs no-drag" onKeyDown={onKey}>
      <span ref={shape} aria-hidden className="plan-tab-shape" data-hidden="" />
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} className="plan-tab" onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Day, Week or Month as a pill of segments, for the page's own row (the web); arrows move between them */
function ViewSegments({ value, onChange, options, label }: { value: View; onChange: (v: View) => void; options: { value: View; label: string }[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const onKey = (e: ReactKeyboardEvent) => {
    const next = radioTarget(e.key, options.findIndex((o) => o.value === value), options.length);
    if (next === null) return;
    e.preventDefault();
    onChange(options[next]!.value);
    box.current?.querySelectorAll('button')[next]?.focus();
  };
  return (
    <div ref={box} role="tablist" aria-label={label} className={SEGMENT_TRACK} onKeyDown={onKey}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" role="tab" aria-selected={on} tabIndex={on ? 0 : -1} onClick={() => onChange(o.value)} className={cn(SEGMENT, SEGMENT_SIZE.sm, on ? 'text-fg' : 'text-muted hover:text-fg')}>
            {on ? <SegmentChip /> : null}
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
      data-today={today || undefined}
      data-past={past || undefined}
      data-outside={outside || undefined}
      data-creating={creating || undefined}
      className={cn(
        'plan-day group/day relative flex min-w-0 flex-col gap-1',
        onCreate && 'plan-day-open cursor-pointer',
        view === 'week' ? 'min-h-48' : 'min-h-28',
        'plan-list:min-h-0',
        'plan-list:grid plan-list:grid-cols-[80px_minmax(0,1fr)] plan-list:items-start plan-list:gap-1',
        outside && 'plan-list:hidden',
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        aria-label={t('planning.showDay', { day: longDay(day) })}
        className={cn('plan-day-head', ROW)}
      >
        <span className={cn('plan-muted', view === 'month' && 'hidden plan-list:inline')}>{date.toLocaleDateString(intlLocale(), { weekday: 'short' })}</span>
        <span className="plan-day-number">{date.getDate()}</span>
      </button>
      {onCreate ? (
        <Tooltip label={t('routines.new')}>
          <button
            type="button"
            aria-label={t('planning.create.on', { day: longDay(day) })}
            onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); onCreate({ x: r.right, y: r.top, day }); }}
            className={cn('plan-day-add group-hover/day:opacity-100', creating && 'opacity-100')}
          >
            <Icon icon={Plus} size={14} />
          </button>
        </Tooltip>
      ) : null}
      {runs.length ? (
        <div className="flex min-w-0 flex-col items-start gap-1">
          {runs.slice(0, cap).map((r) => <RunChip key={`${r.routine.id}:${r.at}`} run={r} bot={botOf.get(r.routine.botId)} tall={view === 'week'} />)}
          {extra > 0 ? (
            <button
              type="button"
              onClick={onOpen}
              aria-label={t('planning.showAll', { day: longDay(day), count: runs.length })}
              className={cn('plan-more', ROW)}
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
      {run.status === 'paused' ? <Icon icon={Pause} size={12} className="plan-muted" />
        : run.status === 'completed' ? <Icon icon={Check} size={12} className="plan-success" />
          : run.status === 'failed' ? <Icon icon={X} size={12} className="plan-danger" />
            : <span className="plan-dot" />}
    </span>
  );
}

const STATUS_KEY = { scheduled: 'planning.scheduled', paused: 'routines.row.paused', running: 'planning.running', completed: 'planning.completed', failed: 'planning.failed' } as const;
const statusText = (run: PlanRun) => tr(STATUS_KEY[run.status]);

/** A run in a day: a week's is its state, time and bot over its name; a month's one line. It opens the routine. */
function RunChip({ run, bot, tall }: { run: PlanRun; bot: Bot | undefined; tall: boolean }) {
  const name = run.routine.name;
  const time = clockTime(run.at);
  return (
    <button
      type="button"
      onClick={() => ui.openModal({ kind: 'routine', routineId: run.routine.id })}
      aria-label={`${name}, ${time}, ${statusText(run)}`}
      data-status={run.status}
      className={cn('plan-run', tall ? 'flex-col gap-0.5' : 'items-center gap-1')}
    >
      <span className="flex w-full min-w-0 items-center gap-1">
        <StatusMark run={run} />
        <span className="plan-muted shrink-0 tabular-nums">{time}</span>
        {tall ? (
          <>
            <span className="flex-1" />
            {bot ? <BotAvatar bot={bot} size={16} still /> : null}
          </>
        ) : <span className="plan-run-name min-w-0 flex-1 truncate">{name}</span>}
      </span>
      {tall ? <span className="plan-run-name line-clamp-2 leading-[1.3] break-words">{name}</span> : null}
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
      className="plan-add"
    >
      <Icon icon={Plus} size={16} />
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
  if (!hours.length) return <div {...space} className={cn('plan-card flex flex-col items-start', onCreate && 'cursor-pointer')}><p className="plan-empty">{t('planning.empty')}</p>{add}</div>;
  return (
    <div {...space} className={cn('plan-card flex min-w-0 flex-col', onCreate && 'cursor-pointer')}>
      {hours.map(([h, list]) => (
        <section
          key={h}
          data-hour={new Date(h).getHours()}
          className="plan-hour grid grid-cols-[64px_minmax(0,1fr)] gap-2"
        >
          <span className="plan-hour-label">{new Date(h).toLocaleTimeString(intlLocale(), { hour: 'numeric' })}</span>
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
    <section aria-label={t('planning.upcoming')} className="plan-card flex min-w-0 flex-col gap-1">
      <h3 className="plan-card-label">{t('planning.upcoming')}</h3>
      {runs.length ? (
        <ul className="flex min-w-0 flex-col gap-0.5">
          {runs.map((r) => <Entry key={`${r.routine.id}:${r.at}`} run={r} bot={botOf.get(r.routine.botId)} when={whenText(r.at, now)} />)}
        </ul>
      ) : <p className="plan-empty">{t('planning.empty')}</p>}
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
        className={cn('plan-entry', ROW)}
      >
        <span className="mt-0.5"><StatusMark run={run} /></span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="plan-entry-name">{r.name}</span>
          <span className={cn('plan-entry-meta', run.status === 'failed' && 'plan-danger')}>{meta}</span>
        </span>
      </button>
      {bot ? (
        <Tooltip label={bot.name}>
          <button
            type="button"
            onClick={() => ui.selectBot(bot.id)}
            aria-label={t('planning.openChat', { name: bot.name })}
            className="plan-bot"
          >
            <BotAvatar bot={bot} size={24} still />
          </button>
        </Tooltip>
      ) : null}
    </li>
  );
}
