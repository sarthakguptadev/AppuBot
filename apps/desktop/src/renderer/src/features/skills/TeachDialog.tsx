import { useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, ListChecks, MousePointerClick, PenLine, Sparkles } from '../../components/ui/icons';
import { Button, Dialog, Field, Icon, Input, SETTINGS_CARD, Select, Textarea, cn } from '../../components/ui';
import { call } from '../../lib/actions';
import { featureUsed } from '../../lib/analytics';
import { rpc } from '../../lib/gateway';
import { IS_MAC } from '../../lib/platform';
import { activeComputer } from '../../lib/gateway';
import { useCloudLink } from '../cloud/cloudClient';
import { SANDBOX_TEACH_WAIT_MS, useBrainComputer } from '../brain/brainSandbox';
import { openBotComputer } from '../brain/SandboxList';
import { setState, ui, useStore } from '../../lib/store';
import { PERMISSIONS_TITLE, settingAnchorId } from '../settings/nav';
import { t, useT } from '../../lib/i18n';
import { cloudWords } from '../cloud/cloudWords';

/** the three steps, worded for the bot being taught (`Who`: its name at the start of a sentence) */
const steps = (who: string, Who: string) => [
  { icon: PenLine, title: t('skills.teach.step.name'), body: t('skills.teach.step.name.body') },
  { icon: MousePointerClick, title: t('skills.teach.step.once'), body: t('skills.teach.step.once.body', { name: who }) },
  { icon: Sparkles, title: t('skills.teach.step.writes', { name: Who }), body: t('skills.teach.step.writes.body') },
];

/** your AppuBot computer: it records what you do on its screen, shown here */
const screenSteps = (who: string, Who: string) => [
  { icon: PenLine, title: t('skills.teach.step.name'), body: t('skills.teach.step.name.body') },
  { icon: MousePointerClick, title: t('skills.teach.step.screen'), body: t('skills.teach.step.screen.body', { name: who }) },
  steps(who, Who)[2]!,
];

/** where nothing can record (a Wayland session, the hooks missing): the skill comes from the description alone */
const manualSteps = (who: string, Who: string) => [
  { icon: PenLine, title: t('skills.teach.step.name'), body: t('skills.teach.step.name.manual') },
  { icon: ListChecks, title: t('skills.teach.step.describe'), body: t('skills.teach.step.describe.body') },
  steps(who, Who)[2]!,
];

/**
 * Start a teach-by-demonstration session. macOS records with the helper (and needs its permissions); Windows and Linux
 * ask the core first (`teach.support`): where it can't record, the dialog asks for the steps in writing instead.
 */
export function TeachDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const tr = useT();
  const bots = useStore((s) => s.bots);
  const selectedBotId = useStore((s) => s.selectedBotId);
  const perms = useStore((s) => s.computer?.permissions);
  const [botId, setBotId] = useState('');
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [busy, setBusy] = useState(false);
  /** Windows/Linux: why recording can't run here (null: it can, or not asked yet) */
  const [noRecording, setNoRecording] = useState<string | null>(null);
  /** your AppuBot computer: it records through its screen (the desktop view opens in teach mode) */
  const [throughScreen, setThroughScreen] = useState(false);
  const onCloud = activeComputer() === 'cloud';
  const onDemand = useBrainComputer(useCloudLink((s) => s.team)) && onCloud;

  useEffect(() => {
    if (!open) return;
    setBotId(selectedBotId ?? bots[0]?.id ?? '');
    setName('');
    setGoal('');
    setBusy(false);
    // Only reset on open; bot list changes shouldn't wipe what the user typed.
  }, [open]);

  useEffect(() => {
    // asked again for the computer on screen each time it opens: what another one said (it can't record) doesn't carry over
    setNoRecording(null);
    setThroughScreen(false);
    // a Mac records with its helper; any other computer (a PC, your AppuBot computer) says how it records
    if (!open || (IS_MAC && !onCloud)) return;
    let live = true;
    rpc('teach.support').then(
      (s) => { if (live) { setNoRecording(s.recording ? null : (s.reason ?? t('skills.teach.noRecording'))); setThroughScreen(s.recording && s.how === 'live'); } },
      () => { if (live) setNoRecording(null); },
    );
    return () => { live = false; };
  }, [open, onCloud]);

  const manual = noRecording !== null;
  // the bot picked below: the dialog speaks of it, not of the default bot
  const picked = bots.find((b) => b.id === botId)?.name;
  const who = picked ?? tr('skills.teach.theBot');
  const Who = picked ?? tr('skills.teach.theBotStart');
  const missingPerms = IS_MAC && !onCloud && (!perms || !perms.accessibility || !perms.screenRecording);
  const valid = botId.length > 0 && name.trim().length > 0 && (!manual || goal.trim().length > 0);

  const start = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    const session = await call('teach.start', { botId, name: name.trim(), goal: goal.trim() }, {
      errorTitle: manual ? tr('skills.teach.startFailed') : tr('skills.teach.recordFailed'),
      // a computer on demand is made first
      ...(onDemand ? { timeoutMs: SANDBOX_TEACH_WAIT_MS } : {}),
    });
    setBusy(false);
    if (!session) return;
    setState({ teach: session });
    featureUsed('teach');
    onClose();
    // the demo is given on your AppuBot computer's screen: it opens here, taken over, mirroring what you do
    if (throughScreen) void openBotComputer(botId, { teach: true });
  };

  const openPermissions = () => {
    onClose();
    ui.openSettings('permissions', settingAnchorId(PERMISSIONS_TITLE));
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={tr('nav.palette.action.teach')}
      description={manual ? tr('skills.teach.desc.manual', { name: who }) : throughScreen ? cloudWords('skills.teach.desc.screen', { name: who }) : tr('skills.teach.desc', { name: who })}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{tr('common.cancel')}</Button>
          <Button variant="primary" loading={busy} disabled={!valid} onClick={() => void start()}>{manual ? tr('skills.teach.write') : tr('skills.teach.start')}</Button>
        </>
      }
    >
      <form onSubmit={(e) => void start(e)} className="flex flex-col gap-4">
        <ol className="grid grid-cols-3 gap-2">
          {(manual ? manualSteps(who, Who) : throughScreen ? screenSteps(who, Who) : steps(who, Who)).map((s, i) => (
            <li key={s.title} className={cn(SETTINGS_CARD, 'flex flex-col gap-2 px-3 py-2.5')}>
              <div className="flex items-center gap-2">
                <span className={cn('flex size-6 items-center justify-center rounded-full', i === 2 ? 'bg-accent-soft text-accent-strong' : 'bg-surface-2 text-fg-2')}>
                  <Icon icon={s.icon} size={14} />
                </span>
                <span className="text-tiny font-medium text-muted">{tr('skills.teach.stepN', { n: i + 1 })}</span>
              </div>
              <div>
                <div className="text-copy font-medium text-fg">{s.title}</div>
                <div className="mt-0.5 text-note text-muted">{s.body}</div>
              </div>
            </li>
          ))}
        </ol>

        {missingPerms ? (
          <div className="flex items-center gap-3 rounded-card bg-warning-soft py-2 pe-2 ps-3.5 text-warning">
            <Icon icon={AlertTriangle} size={16} className="shrink-0" />
            <div className="min-w-0 flex-1 text-note">
              {tr('skills.teach.needsAccess', { name: Who })}
            </div>
            <Button size="sm" variant="secondary" onClick={openPermissions}>{tr('general.lid.setup')}</Button>
          </div>
        ) : null}

        {manual ? (
          <div className="flex items-start gap-3 rounded-card bg-warning-soft py-2 pe-3 ps-3.5 text-warning">
            <Icon icon={AlertTriangle} size={16} className="mt-px shrink-0" />
            <div className="min-w-0 flex-1 text-note">
              {noRecording} {tr('skills.teach.manualNote', { name: who })}
            </div>
          </div>
        ) : null}

        <Field label={tr('skills.teach.bot')}>
          <Select value={botId} onChange={(e) => setBotId(e.target.value)}>
            {bots.length === 0 ? <option value="">{tr('sidebar.noBots')}</option> : null}
            {bots.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
        </Field>
        <Field label={tr('skills.teach.taskName')} hint={tr('skills.teach.taskName.hint')}>
          <Input autoFocus data-autofocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr('skills.teach.taskName.placeholder')} maxLength={80} />
        </Field>
        <Field label={manual ? tr('skills.teach.stepsLabel') : tr('skills.teach.goal')} hint={manual ? tr('skills.teach.stepsHint') : tr('skills.teach.goalHint')}>
          <Textarea
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            minRows={manual ? 4 : 2}
            maxHeight={manual ? 220 : 140}
            placeholder={manual
              ? tr('skills.teach.stepsPlaceholder')
              : tr('skills.teach.goalPlaceholder')}
          />
        </Field>
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Dialog>
  );
}
