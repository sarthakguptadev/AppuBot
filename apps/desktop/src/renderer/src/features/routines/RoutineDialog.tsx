import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { Routine } from '@appubot/protocol';
import { Button, CardRow, Dialog, FIELD_LABEL, Field, Icon, Input, SETTINGS_CARD, SETTINGS_ROW_BUTTON, Select, SettingsCard, Switch, Textarea, cn } from '../../components/ui';
import { ChevronDown } from '../../components/ui/icons';
import { IS_WEB } from '../../lib/platform';
import { useBrainComputer } from '../brain/brainSandbox';
import { useCloudLink } from '../cloud/cloudClient';
import { call } from '../../lib/actions';
import { byId, getState, pushToast, setState, upsertBy, useStore } from '../../lib/store';
import { SchedulePicker } from './SchedulePicker';
import { RoutineHistory } from './RoutineHistory';
import { DEFAULT_SENTENCE, scheduleFields, sentenceOf, type Sentence } from './scheduleSentence';
import { useT } from '../../lib/i18n';
import { droppedSettings, localZone } from '../planning/plan';
import { featureUsed } from '../../lib/analytics';

/**
 * The web's card of options: two columns every row shares, so the choices are one width in any language, and one row
 * height. On a phone a choice has a line of its own.
 */
const OPTIONS = cn(SETTINGS_CARD, 'grid grid-cols-[minmax(0,1fr)_fit-content(64%)] gap-x-3 border-[length:var(--ab-hair)] border-[var(--ab-hairline)] shadow-none');
const LINE = 'border-t border-[color-mix(in_srgb,var(--ab-fg)_5%,transparent)]';
const OPTION = 'col-span-2 grid min-h-13 grid-cols-subgrid py-2 [&>:last-child]:min-w-0';
const CHOICE = 'max-[480px]:flex max-[480px]:flex-col max-[480px]:items-stretch max-[480px]:gap-1.5 max-[480px]:py-3';

/** What few people change, folded under one quiet row at the foot of the card. */
function MoreOptions({ open, onToggle, children }: { open: boolean; onToggle: () => void; children: ReactNode }) {
  const t = useT();
  const id = useId();
  return (
    <>
      <button type="button" data-more-options aria-expanded={open} aria-controls={id} onClick={onToggle} className={cn(SETTINGS_ROW_BUTTON, LINE, 'col-span-2 h-control-xl ps-pad pe-6 text-copy text-muted hover:text-fg')}>
        <span className="min-w-0 flex-1 truncate">{t('routines.dialog.more')}</span>
        <Icon icon={ChevronDown} size={14} className={cn('shrink-0 transition-transform duration-200 ease-rare motion-reduce:transition-none', open && 'rotate-180')} />
      </button>
      <div
        id={id}
        inert={!open}
        className={cn('col-span-2 grid grid-cols-subgrid transition-[grid-template-rows,opacity] ease-rare motion-reduce:transition-none', open ? 'grid-rows-[1fr] opacity-100 duration-200' : 'grid-rows-[0fr] opacity-0 duration-150')}
      >
        <div className="col-span-2 grid min-h-0 grid-cols-subgrid overflow-hidden">{children}</div>
      </div>
    </>
  );
}

/** Create or edit a routine: a new one is for `botId`, else the selected bot. */
export function RoutineDialog({ open, onClose, routineId, botId: forBot }: { open: boolean; onClose: () => void; routineId?: string; botId?: string }) {
  const t = useT();
  const routine = useStore((s) => (routineId ? s.routines.find((r) => r.id === routineId) : undefined));
  const botName = useStore((s) => {
    const id = routine?.botId ?? forBot ?? s.selectedBotId;
    return s.bots.find((b) => b.id === id)?.name;
  });
  const isNew = !routineId;
  // a bot in the cloud runs whether the app is open or not
  const team = useCloudLink((s) => s.team);
  const inCloud = useBrainComputer(team) && IS_WEB;

  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [sched, setSched] = useState<Sentence>(DEFAULT_SENTENCE);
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
  const moreOpen = more ?? changed;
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

  const deliver = (
    <CardRow title={t('routines.dialog.deliver')} description={IS_WEB ? undefined : t('routines.dialog.deliverDesc')} className={cn(IS_WEB && OPTION, IS_WEB && CHOICE)}>
      <Select fit={!IS_WEB} aria-label={t('routines.dialog.deliver')} value={deliverTo} onChange={(e) => setDeliverTo(e.target.value === 'thread' ? 'thread' : 'notify')}>
        <option value="notify">{t('routines.dialog.notify')}</option>
        <option value="thread">{t('routines.dialog.thread')}</option>
      </Select>
    </CardRow>
  );
  const rest = (
    <>
      {once ? null : (
        <CardRow title={t('planning.create.onLimit')} className={cn(IS_WEB && OPTION, IS_WEB && LINE, IS_WEB && CHOICE)}>
          <Select fit={!IS_WEB} aria-label={t('planning.create.onLimit')} value={onLimit} onChange={(e) => setOnLimit(e.target.value === 'skip' ? 'skip' : 'wait')}>
            <option value="wait">{t('planning.create.onLimit.wait')}</option>
            <option value="skip">{t('planning.create.onLimit.skip')}</option>
          </Select>
        </CardRow>
      )}
      {inCloud ? null : (
        <CardRow title={t('planning.create.onMissed')} className={cn(IS_WEB && OPTION, IS_WEB && LINE, IS_WEB && CHOICE)}>
          <Select fit={!IS_WEB} aria-label={t('planning.create.onMissed')} value={onMissed} onChange={(e) => setMissed(e.target.value === 'once' ? 'once' : 'skip')}>
            <option value="skip">{t('planning.create.onMissed.skip')}</option>
            <option value="once">{t('planning.create.onMissed.once')}</option>
          </Select>
        </CardRow>
      )}
      <CardRow title={t('planning.create.newThread')} className={cn(IS_WEB && OPTION, IS_WEB && LINE)}>
        <Switch checked={newThread} onChange={setNewThread} label={t('planning.create.newThread')} />
      </CardRow>
      <CardRow title={t('routines.dialog.enabled')} description={IS_WEB ? undefined : t('routines.dialog.enabledDesc')} className={cn(IS_WEB && OPTION, IS_WEB && LINE)}>
        <Switch checked={enabled} onChange={setEnabled} label={t('routines.dialog.enabled')} />
      </CardRow>
    </>
  );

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
          <SchedulePicker value={sched} onChange={setSched} />
        </div>

        {IS_WEB ? (
          <div className={OPTIONS}>
            {deliver}
            <MoreOptions open={moreOpen} onToggle={() => setMore(!moreOpen)}>{rest}</MoreOptions>
          </div>
        ) : <SettingsCard>{deliver}{rest}</SettingsCard>}
        {routineId ? <RoutineHistory routineId={routineId} onOpen={onClose} /> : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
