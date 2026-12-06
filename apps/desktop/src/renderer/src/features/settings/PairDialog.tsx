import { Button, Dialog } from '../../components/ui';
import { useSelfHostedOnScreen, useThisComputer } from '../cloud/thisComputer';
import { PairingView } from './PairingView';
import { machineParams, useT } from '../../lib/i18n';

/**
 * Pairing a phone with this Mac: the QR and code (PairingView). A remote computer (your AppuBot computer, a team's)
 * is paired from the phone itself, through the account it signs in to: a code from this window would carry that
 * computer's own addresses, which no phone can reach.
 */
export function PairDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const computer = useThisComputer();
  // a self-hosted computer pairs a phone itself (its QR carries its public address)
  const selfHosted = useSelfHostedOnScreen();
  const remote = computer.remote && !selfHosted;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t('prefs.pair.title')}
      description={remote ? t('prefs.pair.remote.desc', { name: computer.name }) : t('prefs.pair.desc')}
      footer={<Button variant="primary" data-autofocus onClick={onClose}>{t('prefs.common.done')}</Button>}
    >
      {remote ? (
        <p className="pt-2 pb-1 text-copy leading-relaxed text-fg-2">
          {t('prefs.pair.remote.body', { name: computer.name, ...machineParams() })}
        </p>
      ) : <PairingView className="pt-2 pb-1" />}
    </Dialog>
  );
}
