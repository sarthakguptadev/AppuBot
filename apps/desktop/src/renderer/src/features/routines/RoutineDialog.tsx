import { useEffect, useState, type FormEvent } from 'react';
import type { Routine } from '@appubot/protocol';
import { Button, CardRow, Dialog, FIELD_LABEL, Field, Input, Select, SettingsCard, Switch, Textarea } from '../../components/ui';
import { call } from '../../lib/actions';
import { byId, getState, pushToast, setState, upsertBy, useStore } from '../../lib/store';
import { SchedulePicker } from './SchedulePicker';
import { RoutineHistory } from './RoutineHistory';
import { DEFAULT_SENTENCE, scheduleFields, sentenceOf, type Sentence } from './scheduleSentence';
import { useT } from '../../lib/i18n';
import { droppedSettings, localZone } from '../planning/plan';

/** Create or edit a routine: a new one is for `botId`, else the selected bot. */
export function RoutineDialog({ open, onClose, routineId, botId: forBot }: { open: boolean; onClose: () => void; routineId?: string; botId?: string }) {
  const t = useT();
  const routine = useStore((s) => (routineId ? s.routines.find((r) => r.id === routineId) : undefined));
  const botName = useStore((s) => {
    const id = routine?.botId ?? forBot ?? s.selectedBotId;
    return s.bots.find((b) => b.id === id)?.name;
  });
  const isNew = !routineId;

  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sched, setSched] = useState<Sentence>(DEFAULT_SENTENCE);
  const [deliverTo, setDeliverTo] = useState<Routine['deliverTo']>('notify');
  const [enabled, setEnabled] = useState(true);
  const [onLimit, setOnLimit] = useState<'wait' | 'skip'>('wait');
  const [missed, setMissed] = useState<'skip' | 'once' | null>(null);
  const [newThread, setNewThread] = useState(false);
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
    setSaving(false);
  }, [open, routineId]);

  const timing = scheduleFields(sched, routine);
  const once = sched.kind === 'once';
  const onMissed = missed ?? (once ? 'once' : 'skip');
  const valid = name.trim().length > 0 && prompt.trim().length > 0 && !!timing && (!isNew || !!(forBot ?? getState().selectedBotId));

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
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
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
          <SchedulePicker value={sched} onChange={setSched} />
        </div>

        <SettingsCard>
          <CardRow title={t('routines.dialog.deliver')} description={t('routines.dialog.deliverDesc')}>
            <Select fit aria-label={t('routines.dialog.deliver')} value={deliverTo} onChange={(e) => setDeliverTo(e.target.value === 'thread' ? 'thread' : 'notify')}>
              <option value="notify">{t('routines.dialog.notify')}</option>
              <option value="thread">{t('routines.dialog.thread')}</option>
            </Select>
          </CardRow>
          {once ? null : (
            <CardRow title={t('planning.create.onLimit')}>
              <Select fit aria-label={t('planning.create.onLimit')} value={onLimit} onChange={(e) => setOnLimit(e.target.value === 'skip' ? 'skip' : 'wait')}>
                <option value="wait">{t('planning.create.onLimit.wait')}</option>
                <option value="skip">{t('planning.create.onLimit.skip')}</option>
              </Select>
            </CardRow>
          )}
          <CardRow title={t('planning.create.onMissed')}>
            <Select fit aria-label={t('planning.create.onMissed')} value={onMissed} onChange={(e) => setMissed(e.target.value === 'once' ? 'once' : 'skip')}>
              <option value="skip">{t('planning.create.onMissed.skip')}</option>
              <option value="once">{t('planning.create.onMissed.once')}</option>
            </Select>
          </CardRow>
          <CardRow title={t('planning.create.newThread')}>
            <Switch checked={newThread} onChange={setNewThread} label={t('planning.create.newThread')} />
          </CardRow>
          <CardRow title={t('routines.dialog.enabled')} description={t('routines.dialog.enabledDesc')}>
            <Switch checked={enabled} onChange={setEnabled} label={t('routines.dialog.enabled')} />
          </CardRow>
        </SettingsCard>
        {routineId ? <RoutineHistory routineId={routineId} onOpen={onClose} /> : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
