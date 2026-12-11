// Planning's other faces: grey cards while the routines are first read, one line when they can't be, a band when the
// clocks change in the days on screen, and the first-run screen when there are no routines at all.
import type { Bot } from '@appubot/protocol';
import { clockTime, intlLocale } from '@appubot/chat-core';
import { Check } from '../../components/ui/icons';
import { BotAvatar, Icon, Menu, cn } from '../../components/ui';
import { ui } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { dayStart, monthDays, nextDay } from './plan';
import './planning.css';

/** the first day on screen whose clock changes (its offset at its start differs from the next day's), if any */
export function clockChangeIn(days: readonly number[]): number | undefined {
  return days.find((d) => new Date(d).getTimezoneOffset() !== new Date(nextDay(d)).getTimezoneOffset());
}

/** A band over the calendar: the clocks change on a day on screen. */
export function ClockBand({ day }: { day: number }) {
  const t = useT();
  const when = new Date(day).toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' });
  return <p className="squircle rounded-[8px] bg-warning-soft px-3 py-1.5 text-note text-warning">{t('planning.clockChange', { day: when })}</p>;
}

/** grey day cards in the view's shape, while the routines are first read */
export function PlanSkeleton({ view }: { view: 'day' | 'week' | 'month' }) {
  const t = useT();
  const cards = view === 'month' ? 35 : view === 'week' ? 7 : 0;
  const bar = 'plan-pulse squircle rounded-[6px] bg-surface-2';
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton">
      {view === 'day' ? (
        <div className="flex flex-col gap-2">{Array.from({ length: 4 }, (_, i) => <div key={i} className={cn(bar, 'h-12')} />)}</div>
      ) : (
        <div className="grid grid-cols-7 gap-1.5 @max-[920px]:grid-cols-1">
          {Array.from({ length: cards }, (_, i) => (
            <div key={i} className={cn('squircle flex flex-col gap-1.5 rounded-[12px] p-1.5 shadow-[inset_0_0_0_1px_var(--ab-hairline)]', view === 'week' ? 'min-h-48' : 'min-h-28', '@max-[920px]:min-h-0')}>
              <div className={cn(bar, 'h-6 w-1/2')} />
              <div className={cn(bar, 'h-8')} />
              <div className={cn(bar, 'h-8')} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** One line when the routines can't be read, with a way to ask again. */
export function PlanError({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="squircle flex items-center justify-between gap-3 rounded-[8px] bg-danger-soft px-3 py-2 text-note text-danger">
      <span className="min-w-0 truncate">{t('routines.error.load')}</span>
      <button
        type="button"
        onClick={onRetry}
        className="squircle inline-flex h-7 shrink-0 items-center rounded-[7px] px-2.5 text-note font-semibold text-fg shadow-[inset_0_0_0_1px_var(--ab-border)] outline-none hover:bg-surface-2 active:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
      >
        {t('chat.failure.retry')}
      </button>
    </div>
  );
}

/** where the samples show on the board (cells of the month), in turn */
const SAMPLE_CELLS = [8, 12, 15, 20, 24, 3, 29];
const SAMPLE_NAMES = ['planning.sample.briefing', 'planning.sample.prices', 'planning.sample.inbox', 'planning.sample.invoices'] as const;
const SAMPLE_TIMES = [[7, 0], [9, 0], [8, 30], [17, 0], [12, 0], [6, 45], [10, 0]] as const;

/**
 * No routines yet: this month's board, faded, with finished runs coming and going on it (the person's own bots),
 * behind a short pitch and a button that makes the first routine (for the one bot, or the one picked).
 */
export function PlanHero({ bots, now }: { bots: Bot[]; now: number }) {
  const t = useT();
  const today = dayStart(now);
  const days = monthDays(today).slice(0, -1);
  const month = new Date(today).getMonth();
  const create = (botId: string) => ui.openModal({ kind: 'routine', botId });
  const [line2a, line2b] = t('planning.hero.line2').split('{word}');
  const button = 'squircle flex h-9 w-full items-center justify-center rounded-[8px] bg-primary text-copy font-semibold text-primary-fg outline-none hover:bg-[color-mix(in_srgb,var(--ab-primary)_88%,var(--ab-bg))] active:bg-primary focus-visible:shadow-[0_0_0_2px_var(--ab-bg),0_0_0_4px_var(--ab-ring)]';
  const samples = SAMPLE_CELLS.map((cell, i) => {
    const d = new Date(days[Math.min(cell, days.length - 1)]!);
    d.setHours(SAMPLE_TIMES[i]![0], SAMPLE_TIMES[i]![1], 0, 0);
    return { cell, i, at: d.getTime(), name: t(SAMPLE_NAMES[i % SAMPLE_NAMES.length]!), bot: bots.length ? bots[i % bots.length] : undefined };
  });
  const chip = (s: (typeof samples)[number]) => (
    <span key={s.i} data-first={s.i < 3 || undefined} className="plan-sample squircle flex flex-col gap-0.5 rounded-[6px] bg-surface-2 px-1.5 py-1 text-note" style={{ animationDelay: `${s.i * 2.2}s` }}>
      <span className="flex items-center gap-1">
        <span className="grid size-4 place-items-center"><Icon icon={Check} size={12} className="text-success" /></span>
        <span className="text-muted tabular-nums">{clockTime(s.at)}</span>
        <span className="flex-1" />
        {s.bot ? <BotAvatar bot={s.bot} size={16} still /> : null}
      </span>
      <span className="truncate text-fg">{s.name}</span>
    </span>
  );
  return (
    <div className="relative flex min-h-full flex-1 flex-col items-center justify-center overflow-hidden @max-[920px]:justify-start @max-[920px]:gap-6 @max-[920px]:px-6 @max-[920px]:py-10">
      <div aria-hidden className="plan-board pointer-events-none absolute inset-0 grid grid-cols-7 auto-rows-[160px] content-center @max-[920px]:hidden">
          {days.map((d, i) => {
            const s = samples.find((x) => x.cell === i);
            return (
              <div key={d} className={cn('flex flex-col gap-1.5 px-3 py-2 shadow-[inset_.5px_.5px_0_var(--ab-hairline)]', new Date(d).getMonth() !== month && 'opacity-45')}>
                <span className={cn('text-copy tabular-nums', d === today ? 'font-semibold text-fg' : 'text-muted/70')}>{new Date(d).getDate()}</span>
                {s ? chip(s) : null}
              </div>
            );
          })}
      </div>
      <div className="relative z-[1] flex w-full max-w-[544px] flex-col items-center gap-4 p-6 text-center">
        <h2 className="text-[32px] font-semibold tracking-[-0.01em] leading-[1.2] @max-[920px]:text-[24px]">
          <span className="block text-muted">{t('planning.hero.line1')}</span>
          <span className="block text-fg">{line2a}<span className="text-accent">{t('planning.hero.word')}</span>{line2b}</span>
        </h2>
        <p className="text-[16px] leading-[1.5] text-muted @max-[920px]:text-[15px]">
          {t('planning.hero.sub1')}<br />{t('planning.hero.sub2')}
        </p>
        {bots.length === 1 ? (
          <span className="mt-2 w-full max-w-[352px]"><button type="button" className={button} onClick={() => create(bots[0]!.id)}>{t('routines.dialog.create')}</button></span>
        ) : bots.length > 1 ? (
          <span className="mt-2 w-full max-w-[352px]">
            <Menu
              align="start"
              matchWidth
              anchorClassName="flex w-full"
              label={t('routines.dialog.create')}
              items={bots.map((b) => ({ label: b.name, leading: <BotAvatar bot={b} size={18} still />, onSelect: () => create(b.id) }))}
              trigger={(p) => <button {...p} type="button" className={button}>{t('routines.dialog.create')}</button>}
            />
          </span>
        ) : null}
      </div>
      <div aria-hidden className="hidden w-full max-w-[352px] flex-col gap-2 @max-[920px]:flex">{samples.slice(0, 3).map(chip)}</div>
    </div>
  );
}
