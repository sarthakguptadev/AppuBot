// Planning's other faces: grey cards while the routines are first read, one line when they can't be, a band when the
// clocks change in the days on screen, and a drawing with a button when there are no routines at all.
import type { CSSProperties } from 'react';
import type { Bot } from '@appubot/protocol';
import { intlLocale } from '@appubot/chat-core';
import { ArtCard, EmptyPage } from '../../components/layout/EmptyPage';
import { BotAvatar, Button, Menu, cn } from '../../components/ui';
import { CHECK_PATH, Plus } from '../../components/ui/icons';
import { ui } from '../../lib/store';
import { useT } from '../../lib/i18n';
import { nextDay } from './plan';
import './planning.css';

/** the first day on screen whose clock changes (its offset at its start differs from the next day's), if any */
export function clockChangeIn(days: readonly number[]): number | undefined {
  return days.find((d) => new Date(d).getTimezoneOffset() !== new Date(nextDay(d)).getTimezoneOffset());
}

/** A band over the calendar: the clocks change on a day on screen. */
export function ClockBand({ day }: { day: number }) {
  const t = useT();
  const when = new Date(day).toLocaleDateString(intlLocale(), { weekday: 'long', month: 'long', day: 'numeric' });
  return <p className="plan-band">{t('planning.clockChange', { day: when })}</p>;
}

/** grey day cards in the view's shape, while the routines are first read */
export function PlanSkeleton({ view }: { view: 'day' | 'week' | 'month' }) {
  const t = useT();
  const cards = view === 'month' ? 35 : view === 'week' ? 7 : 0;
  const bar = 'plan-pulse plan-bar';
  return (
    <div role="status" aria-busy="true" aria-label={t('ui.loading')} className="ab-skeleton">
      {view === 'day' ? (
        <div className="plan-ghost flex flex-col gap-2">{Array.from({ length: 4 }, (_, i) => <div key={i} className={cn(bar, 'h-12')} />)}</div>
      ) : (
        <div className="grid grid-cols-7 gap-1.5 @max-[920px]:grid-cols-1">
          {Array.from({ length: cards }, (_, i) => (
            <div key={i} className={cn('plan-ghost flex flex-col gap-1', view === 'week' ? 'min-h-48' : 'min-h-28', '@max-[920px]:min-h-0')}>
              <div className={cn(bar, 'h-7 w-1/2')} />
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
    <div role="alert" className="plan-bad">
      <span className="min-w-0 truncate">{t('routines.error.load')}</span>
      <button type="button" onClick={onRetry} className="page-top-btn shrink-0">
        {t('chat.failure.retry')}
      </button>
    </div>
  );
}

/** No routines yet: what a routine is, drawn, and a button that makes the first one (for the one bot, or the one picked). */
export function PlanStart({ bots }: { bots: Bot[] }) {
  const t = useT();
  const create = (botId: string) => ui.openModal({ kind: 'routine', botId });
  const label = <span className="truncate leading-normal">{t(bots.length ? 'routines.dialog.create' : 'sidebar.newBot')}</span>;
  return (
    <EmptyPage art={<Drawing />} title={t('planning.start.title')} line={t('planning.start.line')}>
      {bots.length > 1 ? (
        <Menu
          align="center"
          label={t('routines.dialog.create')}
          items={bots.map((b) => ({ label: b.name, leading: <BotAvatar bot={b} size={18} still />, onSelect: () => create(b.id) }))}
          trigger={(p) => <Button {...p} variant="primary" size="xl" className="max-w-full">{label}</Button>}
        />
      ) : (
        <Button variant="primary" size="xl" icon={bots.length ? undefined : Plus} onClick={() => (bots[0] ? create(bots[0].id) : ui.openModal({ kind: 'new-bot' }))} className="max-w-full">{label}</Button>
      )}
    </EmptyPage>
  );
}

const Check = () => <svg viewBox="0 0 24 24" className="plan-art-mark"><path pathLength={1} d={CHECK_PATH} className="plan-art-check" /></svg>;
const Dot = ({ next }: { next?: boolean }) => <svg viewBox="0 0 24 24" className="plan-art-mark"><circle cx="12" cy="12" r="7" fill={next ? 'var(--empty-ink)' : 'color-mix(in srgb, var(--page-fg) 22%, transparent)'} /></svg>;
/** a bot's face: round, two eyes */
const Face = ({ quiet }: { quiet?: boolean }) => (
  <svg viewBox="0 0 24 24" className="plan-art-face">
    <circle cx="12" cy="12" r="12" fill={quiet ? 'color-mix(in srgb, var(--page-fg) 22%, transparent)' : 'var(--empty-ink)'} />
    {[8.4, 15.6].map((x) => <ellipse key={x} cx={x} cy="11" rx="1.7" ry="2.5" fill="#fff" />)}
  </svg>
);

/** a clock, a day with a run done, the next one and one to come, and what a run brings back */
function Drawing() {
  return (
    <>
      <ArtCard at="left">
        <i data-title />
        <svg viewBox="0 0 78 78" className="plan-art-clock">
          <circle cx="39" cy="39" r="35" />
          <path d="M39 39 L52 46" />
          <path d="M39 39 V18" className="plan-art-hand" />
        </svg>
      </ArtCard>
      <ArtCard at="right">
        <i data-title /><i /><i /><i /><i />
      </ArtCard>
      <ArtCard at="middle">
        <i data-title />
        <div className="plan-art-runs">
          <div className="plan-art-run" style={{ '--short': '18%' } as CSSProperties}><Check /><i /><Face quiet /></div>
          <div className="plan-art-run" data-next style={{ '--short': '6%' } as CSSProperties}><Dot next /><i /><Face /></div>
          <div className="plan-art-run" style={{ '--short': '30%' } as CSSProperties}><Dot /><i /><Face quiet /></div>
        </div>
      </ArtCard>
    </>
  );
}
