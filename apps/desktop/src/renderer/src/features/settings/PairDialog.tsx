import { Button, Dialog } from '../../components/ui';
import { useThisComputer } from '../cloud/thisComputer';
import { useDevicesCloud } from '../devices/devicesPage';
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
  const cloudItself = useDevicesCloud();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title={t('prefs.pair.title')}
      footer={<Button variant="primary" data-autofocus onClick={onClose}>{t('prefs.common.done')}</Button>}
    >
      {computer.remote ? (
        <p className="pt-2 pb-1 text-copy text-fg-2">
          {cloudItself ? t('devices.signedIn.none') : t('prefs.pair.remote.body', { name: computer.name, ...machineParams() })}
        </p>
      ) : <PairingView className="pt-2 pb-1" />}
    </Dialog>
  );
}
