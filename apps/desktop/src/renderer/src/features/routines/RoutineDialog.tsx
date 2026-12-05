import { useEffect, useState, type FormEvent } from 'react';
import type { Routine } from '@appubot/protocol';
import { BotAvatar, Button, CardRow, Dialog, FIELD_HINT, FIELD_LABEL, Field, Input, Select, SettingsCard, Switch, Textarea, TimePicker, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { cronToHuman, shortDayName, cronToSpec, parseTimeValue, specToCron, timeValue, type ScheduleSpec } from '@appubot/chat-core';
import { byId, getState, setState, upsertBy, useStore } from '../../lib/store';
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
interface SchedState { freq: Freq; time: string; minute: number; days: number[]; day: number; cron: string }
const DEFAULT_SCHED: SchedState = { freq: 'weekdays', time: '09:00', minute: 0, days: [1, 3, 5], day: 1, cron: '0 9 * * 1-5' };

function schedFrom(cron: string): SchedState {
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
function cronOf(st: SchedState): string | null {
  if (st.freq === 'custom') return looksLikeCron(st.cron) ? st.cron.trim() : null;
  if (st.freq === 'hourly') return specToCron({ kind: 'hourly', minute: st.minute });
  const t = parseTimeValue(st.time);
  if (!t) return null;
  if (st.freq === 'days') return st.days.length ? specToCron({ kind: 'days', days: st.days, ...t }) : null;
  if (st.freq === 'monthly') return specToCron({ kind: 'monthly', day: Math.min(31, Math.max(1, st.day)), ...t });
  return specToCron({ kind: st.freq, ...t });
}

/** Create or edit a routine for the selected bot. */
export function RoutineDialog({ open, onClose, routineId }: { open: boolean; onClose: () => void; routineId?: string }) {
  const t = useT();
  const computer = useThisComputer();
  const routine = useStore((s) => (routineId ? s.routines.find((r) => r.id === routineId) : undefined));
  const bots = useStore((s) => s.bots);
  const isNew = !routineId;
  // a new routine's bot: picked here (2026-12-05: Planning's "New routine" had no bot to choose), the one on screen first
  const [pickedBot, setPickedBot] = useState<string | null>(null);
  const botId = routine?.botId ?? pickedBot;
  const botName = bots.find((b) => b.id === botId)?.name;

  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sched, setSched] = useState<SchedState>(DEFAULT_SCHED);
  const patchSched = (p: Partial<SchedState>) => setSched((s) => ({ ...s, ...p }));
  const [deliverTo, setDeliverTo] = useState<Routine['deliverTo']>('notify');
  const [enabled, setEnabled] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const r = routineId ? getState().routines.find((x) => x.id === routineId) : undefined;
    setName(r?.name ?? '');
    setPrompt(r?.prompt ?? '');
    setSched(r ? schedFrom(r.schedule) : DEFAULT_SCHED);
    setDeliverTo(r?.deliverTo ?? 'notify');
    setEnabled(r?.enabled ?? true);
    setSaving(false);
    const s = getState();
    setPickedBot(s.bots.some((b) => b.id === s.selectedBotId) ? s.selectedBotId : s.bots[0]?.id ?? null);
  }, [open, routineId]);

  const schedule = cronOf(sched) ?? '';
  const cronOk = !!schedule;
  const human = cronOk ? cronToHuman(schedule) : '';
  const valid = name.trim().length > 0 && prompt.trim().length > 0 && cronOk && (!isNew || !!botId);

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    const fields = { name: name.trim(), prompt: prompt.trim(), schedule, deliverTo, enabled };
    let res: Routine | undefined;
    if (isNew) {
      if (!botId) { setSaving(false); return; }
      res = await call('routines.create', { botId, ...fields }, { errorTitle: t('routines.error.create'), success: t('routines.created') });
    } else {
      res = await call('routines.update', { id: routineId, patch: fields }, { errorTitle: t('routines.error.save'), success: t('routines.saved') });
    }
    setSaving(false);
    if (!res) return;
    const saved = res;
    setState((s) => ({ routines: upsertBy(s.routines, saved, byId) }));
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={isNew ? t('routines.new') : t('routines.edit')}
      description={botName ? t('routines.dialog.desc', { name: botName }) : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" loading={saving} disabled={!valid} onClick={() => void submit()}>
            {isNew ? t('routines.dialog.create') : t('routines.dialog.save')}
          </Button>
        </>
      }
    >
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        {isNew && bots.length > 1 ? (
          <div className="flex flex-col gap-2">
            <span className={FIELD_LABEL}>{t('routines.dialog.bot')}</span>
            <div role="radiogroup" aria-label={t('routines.dialog.bot')} className="flex flex-wrap gap-1.5">
              {bots.map((b) => {
                const on = b.id === botId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => setPickedBot(b.id)}
                    className={cn('ab-press squircle flex h-8 items-center gap-1.5 rounded-full ps-1 pe-3 text-ui font-medium outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', on ? 'bg-fg text-[var(--ab-content)]' : 'bg-surface-2 text-fg-2 hover:bg-[color-mix(in_srgb,var(--ab-fg)_9%,transparent)]')}
                  >
                    <BotAvatar bot={b} size={24} still />
                    <span className="max-w-[10rem] truncate">{b.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
        <Field label={t('routines.dialog.name')}>
          <Input autoFocus data-autofocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('routines.dialog.namePlaceholder')} maxLength={80} />
        </Field>
        <Field label={t('routines.dialog.prompt')} hint={t('routines.dialog.promptHint')}>
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            minRows={4}
            maxHeight={220}
            placeholder={t('routines.dialog.promptPlaceholder')}
          />
        </Field>

        <div className="flex flex-col gap-2.5">
          <span className={FIELD_LABEL}>{t('routines.dialog.schedule')}</span>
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
        </div>

        <SettingsCard>
          <CardRow title={t('routines.dialog.deliver')} description={t('routines.dialog.deliverDesc')}>
            <Select fit aria-label={t('routines.dialog.deliver')} value={deliverTo} onChange={(e) => setDeliverTo(e.target.value === 'thread' ? 'thread' : 'notify')}>
              <option value="notify">{t('routines.dialog.notify')}</option>
              <option value="thread">{t('routines.dialog.thread')}</option>
            </Select>
          </CardRow>
          <CardRow title={t('routines.dialog.enabled')} description={t('routines.dialog.enabledDesc')}>
            <Switch checked={enabled} onChange={setEnabled} label={t('routines.dialog.enabled')} />
          </CardRow>
        </SettingsCard>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
