/**
 * An update ready while the sidebar (and its update card) isn't on screen, on a rail page or with the sidebar folded:
 * the strip over the page says so, with Restart, once per version. It goes when the sidebar shows again (the card is there) and
 * doesn't come back for that version; Settings › About still has it.
 */
import { useEffect } from 'react';
import type { SystemInfo } from '@appubot/protocol';
import { dismissToast, pushToast } from '../../lib/store';
import { useAppUpdate } from '../../lib/thisMac';
import { APP_SPOT } from '../../lib/said';
import { t } from '../../lib/i18n';
import { restartToUpdate } from './restartToUpdate';

const TOAST = 'update-ready';
/** the version the toast was raised for this run */
let raised: string | null = null;

/** Whether the ready toast is raised now: an update ready, the sidebar hidden, and not raised for this version yet. */
export function raiseUpdateToast(update: SystemInfo['update'], sidebarShown: boolean, raisedFor: string | null): boolean {
  return update?.state === 'ready' && !sidebarShown && raisedFor !== (update.version ?? '');
}

export function useUpdateToast(sidebarShown: boolean): void {
  const update = useAppUpdate();
  const ready = update?.state === 'ready';
  const version = update?.version;
  useEffect(() => {
    if (!ready || sidebarShown) { dismissToast(TOAST); return; }
    if (!raiseUpdateToast(update, sidebarShown, raised)) return;
    raised = version ?? '';
    pushToast({
      id: TOAST,
      title: t('update.ready'),
      ...(version ? { body: t('update.version', { version }) } : {}),
      level: 'info',
      sticky: true,
      at: APP_SPOT,
      actions: [{ label: t('update.restart'), primary: true, onClick: () => { dismissToast(TOAST); void restartToUpdate(version); } }],
    });
  }, [ready, version, sidebarShown]); // eslint-disable-line react-hooks/exhaustive-deps
}
