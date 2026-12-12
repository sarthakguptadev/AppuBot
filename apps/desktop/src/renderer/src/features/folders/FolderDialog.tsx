import { FOLDER_NAME_MAX } from '@appubot/protocol';
import { useT } from '../../lib/i18n';
import type { Modal } from '../../lib/store';
import { NameDialog } from '../cloud/CloudTeams';

/** A sidebar folder's name, new or changed: the app's own dialog for a name. */
export function FolderDialog({ modal, onClose }: { modal: Extract<Modal, { kind: 'folder' }> | null; onClose: () => void }) {
  const t = useT();
  if (!modal) return null;
  return (
    <NameDialog
      open onClose={onClose} current={modal.name ?? ''} busy={false} max={FOLDER_NAME_MAX}
      title={modal.name === undefined ? t('sidebar.newFolder') : t('folders.rename')} label={t('folders.name')}
      onSave={async (name) => ((await modal.onSave(name)) === false ? t('folders.exists') : true)}
    />
  );
}
