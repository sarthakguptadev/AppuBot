import { useEffect } from 'react';
import { Bell } from '../../../components/ui/icons';
import { Icon, cn } from '../../../components/ui';
import { COMPUTER_USE, IS_MAC, PLATFORM } from '../../../lib/platform';
import { machineParams, useT } from '../../../lib/i18n';
import { macSettingsOf, useStore } from '../../../lib/store';
import { useCloudLacks } from '../../cloud/useCloudLacks';
import { CheckAgain, PermissionEnd, PermissionRows, refreshComputerStatus } from '../../computer/PermissionRows';
import { turnOnNotifications, useNotificationAccess } from '../../notifications/access';
import { PERMISSIONS_TITLE, settingAnchorId } from '../nav';
import { ROW_DIVIDERS, SETTINGS_CARD, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SettingsGroup } from './shared';

/**
 * Everything AppuBot needs the system to allow, in Settings › About: computer use's grants (macOS) or what it reaches
 * apps through (Windows, Linux), and notifications. Always there, each with its state: Grant/Allow for what's missing,
 * Allowed for what's given. While something is missing, About's nav row carries a dot (`usePermissionsNeeded`).
 */

/** computer use can't run: macOS hasn't granted Accessibility or Screen Recording, or Windows/Linux can't reach apps */
function useComputerMissing(): boolean {
  return useStore((s) => COMPUTER_USE && !!s.computer?.available && (!s.computer.permissions.accessibility || !s.computer.permissions.screenRecording));
}

/** notifications are on in AppuBot but the OS hides them (or hasn't been asked) */
function useNotificationsMissing(): boolean {
  const access = useNotificationAccess();
  // this Mac's own switch: it is this Mac that shows them, also for an AppuBot computer's bots
  const wanted = useStore((s) => macSettingsOf(s)?.notifications.desktop ?? false);
  return wanted && (access === 'off' || access === 'not-asked');
}

/** Something `PermissionsGroup` lists is still missing (the Permissions nav row shows a dot). */
export function usePermissionsNeeded(): boolean {
  const computer = useComputerMissing();
  const notifications = useNotificationsMissing();
  // an AppuBot computer has no system permissions of its own to grant: there only this Mac's notifications count
  const lacks = useCloudLacks();
  return (computer && !lacks.permissions) || notifications;
}

function NotificationRow() {
  const t = useT();
  const access = useNotificationAccess();
  const wanted = useStore((s) => macSettingsOf(s)?.notifications.desktop ?? false);
  const ok = access === 'on';
  return (
    <div className={cn(SETTINGS_CARD, ROW_DIVIDERS)}>
      <div className={cn('flex items-center gap-3', SETTINGS_ROW)}>
        <Icon icon={Bell} size={17} className={cn('shrink-0', ok || access === 'unknown' || !wanted ? 'text-fg-2' : 'text-warning')} />
        <div className="min-w-0 flex-1">
          <div className="text-copy font-medium text-fg">{t('general.notifications')}</div>
          <div className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>
            {!wanted ? t('prefs.permissions.notify.off') : access === 'unknown' ? t('prefs.permissions.notify.unknown', machineParams()) : t('prefs.permissions.notify.why')}
          </div>
        </div>
        {ok ? <PermissionEnd state="ok" />
          : access === 'unknown' ? <PermissionEnd state="info" label={t('prefs.permissions.cantTell')} />
            : PLATFORM === 'linux' ? <PermissionEnd state="missing" label={t('prefs.permissions.off')} />
              : <PermissionEnd state="missing" title={t('general.notifications')} action={access === 'not-asked' ? t('prefs.permissions.allow') : t('prefs.permissions.open')} onAction={() => void turnOnNotifications()} />}
      </div>
    </div>
  );
}

export function PermissionsGroup() {
  const t = useT();
  const computerMissing = useComputerMissing();
  // with an AppuBot computer on screen the page is this Mac's notifications alone: it is this Mac that shows them
  // (the page used to be hidden there, so they couldn't be allowed without switching back)
  const lacks = useCloudLacks();
  useEffect(() => { void refreshComputerStatus(); }, []);

  // two titled groups, like every other page: what bots reach the computer through, then notifications (the one
  // group where computer use doesn't exist)
  if (!COMPUTER_USE || lacks.permissions) {
    return (
      <SettingsGroup title={t('general.notifications')} action={<CheckAgain />} bare>
        <NotificationRow />
      </SettingsGroup>
    );
  }
  return (
    <>
      <SettingsGroup title={t('settings.page.computer')} action={<CheckAgain />} bare>
        <PermissionRows settings />
        {computerMissing && IS_MAC ? (
          <p className="px-4 text-note leading-snug text-muted">{t('prefs.permissions.restartNote')}</p>
        ) : null}
      </SettingsGroup>
      <SettingsGroup title={t('general.notifications')} bare>
        <NotificationRow />
      </SettingsGroup>
    </>
  );
}

/** Settings › Permissions: the whole page (the search and the chat's notices land on its anchor). */
export function PermissionsSection() {
  return (
    <div id={settingAnchorId(PERMISSIONS_TITLE)} className="scroll-mt-24">
      <PermissionsGroup />
    </div>
  );
}
