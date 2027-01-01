import { useEffect, useState, type FormEvent } from 'react';
import type { Routine } from '@appubot/protocol';
import { Button, Dialog, FIELD_LABEL, Field, Input, Textarea } from '../../components/ui';
import { call } from '../../lib/actions';
import { byId, getState, pushToast, setState, upsertBy, useStore } from '../../lib/store';
import { SchedulePicker } from './SchedulePicker';
import { RoutineOptions, useNeverClosed } from './RoutineOptions';
import { RoutineHistory } from './RoutineHistory';
import { DEFAULT_SENTENCE, scheduleFields, sentenceOf, type ScheduleSentence, droppedSettings, localZone } from '@appubot/chat-core';
import { useT } from '../../lib/i18n';
import { featureUsed } from '../../lib/analytics';

/** Create or edit a routine: a new one is for `botId`, else the selected bot. */
export function RoutineDialog({ open, onClose, routineId, botId: forBot }: { open: boolean; onClose: () => void; routineId?: string; botId?: string }) {
  const t = useT();
  const routine = useStore((s) => (routineId ? s.routines.find((r) => r.id === routineId) : undefined));
  const botName = useStore((s) => {
    const id = routine?.botId ?? forBot ?? s.selectedBotId;
    return s.bots.find((b) => b.id === id)?.name;
  });
  const isNew = !routineId;
  const inCloud = useNeverClosed();

  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sched, setSched] = useState<ScheduleSentence>(DEFAULT_SENTENCE);
  const [deliverTo, setDeliverTo] = useState<Routine['deliverTo']>('notify');
  const [enabled, setEnabled] = useState(true);
  const [onLimit, setOnLimit] = useState<'wait' | 'skip'>('wait');
  const [missed, setMissed] = useState<'skip' | 'once' | null>(null);
  const [newThread, setNewThread] = useState(false);
  const [more, setMore] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const r = routineId ? getState().routines.find((x) => x.id === routineId) : undefined;
    setName(r?.name ?? '');
    setPrompt(r?.prompt ?? '');
    setSched(r ? sentenceOf(r) : DEFAULT_SENTENCE);
    setDeliverTo(r?.deliverTo ?? 'notify');
    setEnabled(r?.enabled ?? true);
    setOnLimit(r?.onLimit ?? 'wait');
    setMissed(r?.onMissed ?? null);
    setNewThread(!!r?.newThread);
    setMore(null);
    setSaving(false);
  }, [open, routineId]);

  const timing = scheduleFields(sched, routine);
  const once = sched.kind === 'once';
  const onMissed = missed ?? (once ? 'once' : 'skip');
  // closed at first, unless one of the options under it isn't what a new routine has
  const changed = !!routine && (!routine.enabled || !!routine.newThread || (routine.once == null && routine.onLimit === 'skip')
    || (!inCloud && !!routine.onMissed && routine.onMissed !== (routine.once == null ? 'skip' : 'once')));
  const valid = name.trim().length > 0 && prompt.trim().length > 0 && !!timing && (!isNew || !!(forBot ?? getState().selectedBotId));

  // a one-off turns itself off once its time has come: given another time, it is on again
  const reschedule = (next: ScheduleSentence) => {
    setSched(next);
    if (routine?.once != null && !routine.enabled && routine.once <= Date.now()) setEnabled(true);
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    if (!timing) return;
    // the run options go out only when set (an older computer keeps reading the routine as it was)
    const options = {
      ...(!once && onLimit !== (routine?.onLimit ?? 'wait') ? { onLimit } : {}),
      ...(missed !== null && missed !== routine?.onMissed ? { onMissed: missed } : isNew ? { onMissed } : {}),
      ...(newThread !== !!routine?.newThread ? { newThread } : {}),
    };
    const fields = { name: name.trim(), prompt: prompt.trim(), ...timing, ...options, deliverTo, enabled };
    let res: Routine | undefined;
    if (isNew) {
      const botId = forBot ?? getState().selectedBotId;
      if (!botId) { setSaving(false); return; }
      const zone = localZone();
      res = await call('routines.create', { botId, ...fields, ...(zone ? { timeZone: zone } : {}) }, { errorTitle: t('routines.error.create'), success: t('routines.created') });
      if (res) featureUsed('routines');
    } else {
      res = await call('routines.update', { id: routineId, patch: fields }, { errorTitle: t('routines.error.save'), success: t('routines.saved') });
    }
    setSaving(false);
    if (!res) return;
    const saved = res;
    if (droppedSettings(fields, saved)) pushToast({ title: t('planning.create.older'), level: 'warning' });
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
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-5">
        <Field label={t('routines.dialog.name')}>
          <Input autoFocus data-autofocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t('routines.dialog.namePlaceholder')} maxLength={80} />
        </Field>
        <Field label={t('routines.dialog.prompt')} hint={t('routines.dialog.promptHint')}>
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            minRows={3}
            maxHeight={220}
            placeholder={t('routines.dialog.promptPlaceholder')}
          />
        </Field>

        <div className="flex flex-col gap-1.5">
          <span className={FIELD_LABEL}>{t('routines.dialog.schedule')}</span>
          <SchedulePicker value={sched} onChange={reschedule} />
        </div>

        <RoutineOptions
          options={{ deliverTo, onLimit, onMissed, newThread, enabled }}
          onChange={(o) => {
            if (o.deliverTo) setDeliverTo(o.deliverTo);
            if (o.onLimit) setOnLimit(o.onLimit);
            if (o.onMissed) setMissed(o.onMissed);
            if (o.newThread !== undefined) setNewThread(o.newThread);
            if (o.enabled !== undefined) setEnabled(o.enabled);
          }}
          once={once}
          more={more ?? changed}
          onMore={setMore}
        />
        {routineId ? <RoutineHistory routineId={routineId} onOpen={onClose} /> : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
