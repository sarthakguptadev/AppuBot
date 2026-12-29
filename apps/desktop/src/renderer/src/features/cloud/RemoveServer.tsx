import { serverSlot } from '@appubot/chat-core';
import { Button, Dialog } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { busyKey, removeServer, useCloud } from './cloudAccount';
import { forgetTeamCloud } from './cloudClient';

/**
 * "Remove <name>?", Remove / Cancel: one of the person's servers off the account (Settings › Account, Billing). It
 * leaves the rail at once (off the screen if it was there); the server stops by itself within minutes.
 */
export function RemoveServerDialog({ server, onClose }: { server: { id: string; name: string } | null; onClose: () => void }) {
  const t = useT();
  const busy = useCloud((s) => !!(server && s.busy[busyKey('serverRemove', server.id)]));
  const remove = async () => {
    if (!server) return;
    if (await removeServer(server.id)) { forgetTeamCloud(serverSlot(server.id)); onClose(); }
  };
  return (
    <Dialog
      open={!!server}
      onClose={onClose}
      size="md"
      title={t('shared.server.removeAsk', { name: server?.name ?? '' })}
      description={t('shared.server.removeKeeps')}
      footer={(
        <>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="danger" loading={busy} onClick={() => void remove()}>{t('prefs.providers.remove')}</Button>
        </>
      )}
    />
  );
}
