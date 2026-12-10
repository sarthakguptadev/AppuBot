// The schedule picker routines and workflows share: how often (hourly, daily, weekdays, some days, monthly, or a cron
// written out), at what time, and the schedule in words below it, in the computer's own time.
import { cronToHuman, shortDayName, cronToSpec, parseTimeValue, specToCron, timeValue, type ScheduleSpec } from '@appubot/chat-core';
import { Button, FIELD_HINT, Input, Select, TimePicker, cn } from '../../components/ui';
import { useThisComputer } from '../cloud/thisComputer';
import { useT } from '../../lib/i18n';

type Freq = ScheduleSpec['kind'];
const FREQS: { id: Freq; label: string }[] = [
  { id: 'hourly', label: 'routines.freq.hourly' },
  { id: 'daily', label: 'routines.freq.daily' },
  { id: 'weekdays', label: 'routines.freq.weekdays' },
  { id: 'days', label: 'routines.freq.days' },
  { id: 'monthly', label: 'routines.freq.monthly' },
  { id: 'custom', label: 'routines.freq.custom' },
];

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

/** How often and when: \`onChange\` gets the fields that changed. */
export function SchedulePicker({ value: sched, onChange: patchSched }: { value: SchedState; onChange: (p: Partial<SchedState>) => void }) {
  const t = useT();
  const computer = useThisComputer();
  const schedule = cronOf(sched) ?? '';
  const cronOk = !!schedule;
  const human = cronOk ? cronToHuman(schedule) : '';
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={t('routines.dialog.howOften')} className="w-44" value={sched.freq} onChange={(e) => {
          const freq = e.target.value as Freq;
          // switching to Advanced starts from what was picked, so it's a small edit rather than a blank field
          patchSched(freq === 'custom' ? { freq, cron: schedule || sched.cron } : { freq });
        }}>
          {FREQS.map((f) => <option key={f.id} value={f.id}>{t(f.label)}</option>)}
        </Select>
        {sched.freq === 'hourly' ? (
          <label className="flex items-center gap-2 text-copy text-fg-2">
            {t('routines.dialog.atMinute')}
            <Select aria-label={t('routines.dialog.minutePast')} className="w-24" value={String(sched.minute)} onChange={(e) => patchSched({ minute: Number(e.target.value) })}>
              {[0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55].map((m) => <option key={m} value={m}>:{String(m).padStart(2, '0')}</option>)}
            </Select>
          </label>
        ) : sched.freq !== 'custom' ? (
          <label className="flex items-center gap-2 text-copy text-fg-2">
            {t('routines.dialog.at')}
            <TimePicker aria-label={t('routines.dialog.time')} value={sched.time} onChange={(time) => patchSched({ time })} />
          </label>
        ) : null}
        {sched.freq === 'monthly' ? (
          <label className="flex items-center gap-2 text-copy text-fg-2">
            {t('routines.dialog.onDay')}
            <Input type="number" min={1} max={31} aria-label={t('routines.dialog.dayOfMonth')} value={sched.day} onChange={(e) => patchSched({ day: Number(e.target.value) || 1 })} className="w-20 tabular-nums" />
          </label>
        ) : null}
      </div>
      {sched.freq === 'days' ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('routines.dialog.days')}>
          {/* Monday first, as a week reads */}
          {[1, 2, 3, 4, 5, 6, 0].map((d) => {
            const on = sched.days.includes(d);
            return (
              <Button
                key={d}
                type="button"
                size="sm"
                variant={on ? 'primary' : 'secondary'}
                aria-pressed={on}
                onClick={() => patchSched({ days: on ? sched.days.filter((x) => x !== d) : [...sched.days, d] })}
                className="min-w-12"
              >
                {shortDayName(d)}
              </Button>
            );
          })}
        </div>
      ) : null}
      {sched.freq === 'custom' ? (
        <Input
          value={sched.cron}
          onChange={(e) => patchSched({ cron: e.target.value })}
          placeholder="0 18 * * 5"
          spellCheck={false}
          aria-label={t('routines.dialog.cron')}
          aria-invalid={!cronOk}
          className="font-mono text-copy"
        />
      ) : null}
      <span className={cn(FIELD_HINT, !cronOk && 'text-danger')}>
        {cronOk
          ? t('routines.dialog.inTime', { schedule: human, computer: computer.of })
          : sched.freq === 'days' ? t('routines.dialog.pickDay')
            : sched.freq === 'custom' ? t('routines.dialog.cronHint')
              : t('routines.dialog.pickTime')}
      </span>
    </>
  );
}
