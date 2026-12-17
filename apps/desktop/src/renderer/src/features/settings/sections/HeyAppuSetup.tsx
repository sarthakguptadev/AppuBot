// Hey Appu's first run, opened as it is turned on: the permissions it needs on a Mac (Accessibility and Screen
// Recording for any picture of the screen, so password fields can be found; Input Monitoring for the key that stops a
// run), then a try on the person's own screen: hold the talk key and say "scroll down", an instant command that needs
// no model. The try is kept as done on this computer, so the sheet comes back only while a permission is missing.
import { useEffect, useState } from 'react';
import { Button, Dialog, Icon } from '../../../components/ui';
import { CircleCheck } from '../../../components/ui/icons';
import { IS_MAC, PLATFORM } from '../../../lib/platform';
import { useT } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { PermissionRows, refreshComputerStatus } from '../../computer/PermissionRows';
import { shortcutLabel } from '../../floating/shortcut';
import { useHeyAppu } from '../../floating/heyAppu/useHeyAppu';
import { updateHeyAppu } from '../../floating/heyAppu/IslandIntro';

const TRIED = 'appubot.heyAppu.tried';

export const heyAppuTried = (): boolean => { try { return localStorage.getItem(TRIED) === '1'; } catch { return false; } };
const markTried = (): void => { try { localStorage.setItem(TRIED, '1'); } catch { /* private storage */ } };

/** What Hey Appu still needs from macOS: Accessibility, Screen Recording, and Input Monitoring once it is known missing. */
export function useHeyAppuPermissionsMissing(): boolean {
  const p = useStore((s) => s.computer?.permissions);
  return IS_MAC && !!p && (!p.accessibility || !p.screenRecording || p.inputMonitoring === false);
}

type Step = 'permissions' | 'try';

export function HeyAppuSetup({ open, talkKey, onClose }: { open: boolean; talkKey: string | null; onClose: () => void }) {
  const t = useT();
  const missing = useHeyAppuPermissionsMissing();
  const [step, setStep] = useState<Step>('try');
  useEffect(() => { if (open) { void refreshComputerStatus(); setStep(missing ? 'permissions' : 'try'); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps -- the first step is picked as it opens
  const state = useHeyAppu(null);
  const [worked, setWorked] = useState(false);
  // an instant command that ran to the end, after the sheet opened
  useEffect(() => { if (open && step === 'try' && state?.instant && state.result?.status === 'done') setWorked(true); }, [open, step, state]);
  useEffect(() => { if (!open) setWorked(false); }, [open]);

  const done = () => {
    if (worked) markTried();
    // the island's first run is this sheet's: not offered again
    updateHeyAppu({ introDone: true });
    onClose();
  };
  const keys = talkKey ? shortcutLabel(talkKey, PLATFORM, t('general.onScreen.space')) : null;
  return (
    <Dialog
      open={open}
      onClose={done}
      size="sm"
      title={t('heyAppu.setup.title')}
      footer={step === 'permissions'
        ? <Button variant="primary" data-autofocus disabled={missing} onClick={() => setStep('try')}>{t('onboarding.continue')}</Button>
        : <Button variant={worked ? 'primary' : 'secondary'} data-autofocus onClick={done}>{t('prefs.common.done')}</Button>}
    >
      {step === 'permissions' ? (
        <PermissionRows settings heyAppu className="pt-2 pb-1" />
      ) : (
        <div className="flex flex-col items-center gap-3 px-2 pt-4 pb-3 text-center">
          {worked ? <Icon icon={CircleCheck} size={28} className="text-success" /> : null}
          <p className="text-copy leading-relaxed text-fg-2">
            {worked ? t('heyAppu.setup.worked') : keys ? t('heyAppu.setup.try', { keys }) : t('heyAppu.setup.tryNoKey')}
          </p>
        </div>
      )}
    </Dialog>
  );
}
