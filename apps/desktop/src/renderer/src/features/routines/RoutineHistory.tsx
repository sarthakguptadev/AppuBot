// A routine's recent runs, newest first, in its editor: when each ran (by hand or at its time) and how it went. A run
// that had a chat opens it.
import { useEffect, useState } from 'react';
import type { RoutineRun } from '@appubot/protocol';
import { clockTime, intlLocale } from '@appubot/chat-core';
import { Check, Clock, Minus, Pause, X } from '../../components/ui/icons';
import { FIELD_LABEL, Icon, cn } from '../../components/ui';
import { activeComputer, rpc } from '../../lib/gateway';
import { onTurnDone } from '../../lib/events';
import { getState, ui, useStore } from '../../lib/store';
import { useT } from '../../lib/i18n';

/** how many runs the editor lists */
export const HISTORY_SHOWN = 10;
/** how far back it looks */
const HISTORY_DAYS = 60;

/** when a run started: today or yesterday at its time, else its date and time */
export function runWhen(at: number, now: number, t: (k: string, v?: Record<string, string>) => string): string {
  const day = (ts: number) => new Date(ts).toDateString();
  const time = clockTime(at);
  if (day(at) === day(now)) return t('routines.history.today', { time });
  if (day(at) === day(now - 86_400_000)) return t('routines.history.yesterday', { time });
  return new Date(at).toLocaleString(intlLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

const STATUS = {
  running: { icon: Clock, tone: 'text-muted', key: 'planning.running' },
  succeeded: { icon: Check, tone: 'text-success', key: 'planning.completed' },
  failed: { icon: X, tone: 'text-danger', key: 'planning.failed' },
  cancelled: { icon: Pause, tone: 'text-muted', key: 'routines.history.stopped' },
  skipped: { icon: Minus, tone: 'text-muted', key: 'routines.history.skipped' },
} as const;

export function RoutineHistory({ routineId, onOpen }: { routineId: string; onOpen: () => void }) {
  const t = useT();
  const connected = useStore((s) => s.conn === 'connected');
  const [runs, setRuns] = useState<RoutineRun[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => onTurnDone(() => setTick((n) => n + 1)), []);
  useEffect(() => {
    if (!connected) return;
    let alive = true;
    const on = activeComputer();
    rpc('routines.runs', { from: Math.max(0, Date.now() - HISTORY_DAYS * 86_400_000), to: Date.now() + 3_600_000 }).then(
      (list) => { if (alive && activeComputer() === on) setRuns(list.filter((r) => r.routineId === routineId).sort((a, b) => b.at - a.at).slice(0, HISTORY_SHOWN)); },
      () => { if (alive) setRuns((r) => r ?? []); },
    );
    return () => { alive = false; };
  }, [connected, routineId, tick]);
  const now = Date.now();
  const open = (r: RoutineRun) => {
    if (r.threadId && getState().threads.some((x) => x.id === r.threadId)) ui.openThread(r.threadId);
    else ui.selectBot(r.botId);
    onOpen();
  };
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className={FIELD_LABEL}>{t('routines.history')}</h3>
      {runs === null ? null : runs.length === 0 ? <p className="text-note text-muted">{t('routines.history.empty')}</p> : (
        <ul className="flex flex-col">
          {runs.map((r) => {
            const s = STATUS[r.status];
            const when = runWhen(r.at, now, t);
            const label = r.manual ? t('routines.history.manual', { time: when }) : when;
            const body = (
              <>
                <span className="min-w-0 flex-1 truncate">
                  {label}
                  {r.status === 'skipped' ? <span className="block text-note text-muted">{t('routines.history.skipped')}</span> : null}
                </span>
                <span role="img" aria-label={t(s.key)} title={t(s.key)} className={cn('grid size-5 shrink-0 place-items-center', s.tone)}>
                  <Icon icon={s.icon} size={14} />
                </span>
              </>
            );
            return (
              <li key={`${r.at}:${r.status}`}>
                {r.threadId ? (
                  <button
                    type="button"
                    onClick={() => open(r)}
                    aria-label={t('routines.history.open', { run: label })}
                    className="squircle flex min-h-9 w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-start text-copy text-fg outline-none hover:bg-surface-2 active:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
                  >
                    {body}
                  </button>
                ) : <div className="flex min-h-9 items-center gap-2 px-2 py-1.5 text-copy text-fg">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
