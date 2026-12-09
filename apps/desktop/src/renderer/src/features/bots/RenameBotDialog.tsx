import { useT } from '../../lib/i18n';
import { updateBot } from '../../lib/actions';
import { useStore } from '../../lib/store';
import { NameDialog } from '../cloud/CloudTeams';

/** A bot's name, changed from its right-click in the sidebar: the computer's own dialog for a name. */
export function RenameBotDialog({ botId, onClose }: { botId: string | null; onClose: () => void }) {
  const t = useT();
  const bot = useStore((s) => (botId ? s.bots.find((b) => b.id === botId) : undefined));
  if (!bot) return null;
  return (
    <NameDialog
      open onClose={onClose} current={bot.name} busy={false}
      title={t('common.rename')} label={t('bots.name')}
      onSave={async (name) => !!(await updateBot(bot, { name }, { errorTitle: t('bots.renameFailed') }))}
    />
  );
}
