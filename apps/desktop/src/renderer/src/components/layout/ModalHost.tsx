import { RenameBotDialog } from '../../features/bots/RenameBotDialog';
import { FolderDialog } from '../../features/folders/FolderDialog';
import { useRef, useState, type ReactNode } from 'react';
import { lazyComponent } from '../../lib/lazyComponent';
import { Button, Dialog, Icon, SettingsSize, cn } from '../ui';
import { AlertTriangle, Info } from '../ui/icons';
import { runConfirm } from './confirmRun';
import { ui, useStore, type Modal } from '../../lib/store';
import { answerQuit, quitBody } from '../../lib/quit';
import { useT } from '../../lib/i18n';
import { QuickSwitcher } from './QuickSwitcher';
import { QuitHint } from './QuitHint';
import { WhatsNewDialog } from '../../features/whatsNew/WhatsNew';
import { ImageGallery } from '../../features/chat/GalleryDialog';
import '../../features/billing/billingRoute';
import { FileViewer } from '../../features/files/FileViewer';
import { LaunchGiftDialog } from '../../features/promo/LaunchGiftDialog';
import { StarPrompt } from '../../features/promo/StarPrompt';

/*
 * The dialogs a launch rarely needs are chunks of their own (~160 KB the window no longer parses before it can draw):
 * each loads the first time it opens, then stays mounted like the rest, so it animates out. `preloadDialogs` fetches
 * them all in a quiet moment after launch (MainLayout), so even a first open draws at once.
 */
const NewBotDialog = lazyComponent(() => import('../../features/bots/NewBotDialog').then((m) => m.NewBotDialog));
const TeachDialog = lazyComponent(() => import('../../features/skills/TeachDialog').then((m) => m.TeachDialog));
const SkillDialog = lazyComponent(() => import('../../features/skills/SkillDialog').then((m) => m.SkillDialog));
const RoutineDialog = lazyComponent(() => import('../../features/routines/RoutineDialog').then((m) => m.RoutineDialog));
const GroupEditorDialog = lazyComponent(() => import('../../features/groups/GroupEditorDialog').then((m) => m.GroupEditorDialog));
const PairDialog = lazyComponent(() => import('../../features/settings/PairDialog').then((m) => m.PairDialog));
const PhoneAppDialog = lazyComponent(() => import('../../features/settings/PhoneApps').then((m) => m.PhoneAppDialog));
const BringBack = lazyComponent(() => import('../../features/bring/BringBack').then((m) => m.BringBack));
const BringBots = lazyComponent(() => import('../../features/bring/BringBots').then((m) => m.BringBots));
const CloudWelcome = lazyComponent(() => import('../../features/cloud/CloudWelcome').then((m) => m.CloudWelcome));
const CloudDevicesDialog = lazyComponent(() => import('../../features/cloud/CloudDevicesDialog').then((m) => m.CloudDevicesDialog));
const PlansHost = lazyComponent(() => import('../../features/billing/Plans').then((m) => m.PlansHost));
const AddComputerDialog = lazyComponent(() => import('../../features/billing/AddComputer').then((m) => m.AddComputerDialog));

export function preloadDialogs(): void {
  for (const c of [NewBotDialog, TeachDialog, SkillDialog, RoutineDialog, GroupEditorDialog, PairDialog, PhoneAppDialog, CloudWelcome, BringBots, CloudDevicesDialog, PlansHost, AddComputerDialog]) void c.preload();
}

/** Mounted from the first time `open` is true (its chunk loading meanwhile), and kept so it can close with its motion. */
function OnceOpened({ open, children }: { open: boolean; children: ReactNode }) {
  const [ever, setEver] = useState(open);
  if (open && !ever) setEver(true);
  return ever ? children : null;
}

/**
 * "Delete …?" and the like: an icon tile (red for what can't be undone), the question and its line, Cancel and the
 * action. The action shows its progress; the dialog closes once it's done, and stays open with the reason when it
 * fails.
 */
function ConfirmDialog({ modal }: { modal: Extract<Modal, { kind: 'confirm' }> | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const t = useT();
  // keeps its text while it animates out; a new one starts without the last one's error
  const last = useRef(modal);
  if (modal && modal !== last.current) { last.current = modal; if (error) setError(''); }
  const shown = last.current;
  const danger = !!shown?.danger;
  return (
    <Dialog
      open={!!modal}
      onClose={ui.closeModal}
      size="sm"
      label={shown?.title}
      hideClose
      bodyClassName="pt-6 pb-5"
      footer={
        <>
          <Button variant="ghost" onClick={ui.closeModal}>{t('common.cancel')}</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            loading={busy}
            data-autofocus
            onClick={async () => {
              if (!modal) return;
              setBusy(true);
              setError('');
              const done = await runConfirm(modal.onConfirm, t('app.error.generic'));
              setBusy(false);
              if (done.ok) ui.closeModal();
              else setError(done.error);
            }}
          >
            {shown?.confirmLabel ?? t('nav.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex gap-4">
        <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', danger ? 'bg-danger-soft text-danger' : 'bg-surface-2 text-fg-2')}>
          <Icon icon={danger ? AlertTriangle : Info} size={20} />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 className="text-title font-semibold tracking-ui text-fg">{shown?.title}</h2>
          {shown?.body ? <p className="mt-1 text-copy text-muted">{shown.body}</p> : null}
          {error ? <p role="alert" className="mt-3 text-ui text-danger">{error}</p> : null}
        </div>
      </div>
    </Dialog>
  );
}

/** Main's "Quit AppuBot?": Cancel, Esc, the backdrop and X all answer no. */
function QuitDialog() {
  const prompt = useStore((s) => s.quitPrompt);
  const t = useT();
  // keeps its text while it animates out
  const last = useRef(prompt);
  if (prompt) last.current = prompt;
  const working = last.current?.working ?? 0;
  return (
    <Dialog
      open={!!prompt}
      onClose={() => answerQuit(false)}
      size="sm"
      title={t('nav.quit.title')}
      footer={
        <>
          <Button variant="ghost" onClick={() => answerQuit(false)}>{t('common.cancel')}</Button>
          <Button variant={working ? 'danger' : 'primary'} data-autofocus onClick={() => answerQuit(true)}>{t('nav.quit.button')}</Button>
        </>
      }
    >
      <p className="text-copy text-fg-2">{quitBody(working)}</p>
    </Dialog>
  );
}

/** All app-level dialogs stay mounted so their exit animations play. */
export function ModalHost() {
  const modal = useStore((s) => s.modal);
  const plansOpen = useStore((s) => s.plans !== null);
  // opened over Settings, a dialog takes its sizes
  const settings = useStore((s) => s.settingsSection !== null);
  const close = ui.closeModal;
  return (
    <>
      <OnceOpened open={modal?.kind === 'new-bot'}><NewBotDialog open={modal?.kind === 'new-bot'} onClose={close} /></OnceOpened>
      <OnceOpened open={modal?.kind === 'teach'}><TeachDialog open={modal?.kind === 'teach'} onClose={close} /></OnceOpened>
      <OnceOpened open={modal?.kind === 'skill'}><SkillDialog open={modal?.kind === 'skill'} onClose={close} botId={modal?.kind === 'skill' ? modal.botId : ''} name={modal?.kind === 'skill' ? modal.name : undefined} /></OnceOpened>
      <OnceOpened open={modal?.kind === 'routine'}><RoutineDialog open={modal?.kind === 'routine'} onClose={close} routineId={modal?.kind === 'routine' ? modal.routineId : undefined} botId={modal?.kind === 'routine' ? modal.botId : undefined} /></OnceOpened>
      <OnceOpened open={modal?.kind === 'group'}><GroupEditorDialog open={modal?.kind === 'group'} onClose={close} groupId={modal?.kind === 'group' ? modal.groupId : undefined} withBotId={modal?.kind === 'group' ? modal.withBotId : undefined} /></OnceOpened>
      <OnceOpened open={plansOpen}><PlansHost /></OnceOpened>
      <RenameBotDialog botId={modal?.kind === 'rename-bot' ? modal.botId : null} onClose={close} />
      <FolderDialog modal={modal?.kind === 'folder' ? modal : null} onClose={close} />
      <QuickSwitcher open={modal?.kind === 'quick'} onClose={close} />
      <OnceOpened open={modal?.kind === 'cloud-welcome'}><CloudWelcome modal={modal?.kind === 'cloud-welcome' ? modal : null} /></OnceOpened>
      <OnceOpened open={modal?.kind === 'bring-bots'}><BringBots open={modal?.kind === 'bring-bots'} /></OnceOpened>
      <OnceOpened open={modal?.kind === 'bring-back'}><BringBack open={modal?.kind === 'bring-back'} /></OnceOpened>
      <SettingsSize.Provider value={settings}>
        <OnceOpened open={modal?.kind === 'pair'}><PairDialog open={modal?.kind === 'pair'} onClose={close} /></OnceOpened>
        <OnceOpened open={modal?.kind === 'phone-app'}><PhoneAppDialog open={modal?.kind === 'phone-app'} onClose={close} /></OnceOpened>
        <OnceOpened open={modal?.kind === 'add-computer'}><AddComputerDialog open={modal?.kind === 'add-computer'} onClose={close} /></OnceOpened>
        <ConfirmDialog modal={modal?.kind === 'confirm' ? modal : null} />
        <OnceOpened open={modal?.kind === 'cloud-devices'}><CloudDevicesDialog modal={modal?.kind === 'cloud-devices' ? modal : null} /></OnceOpened>
        <WhatsNewDialog />
      </SettingsSize.Provider>
      <LaunchGiftDialog />
      <StarPrompt />
      <ImageGallery />
      <FileViewer />
      <QuitDialog />
      <QuitHint />
    </>
  );
}
