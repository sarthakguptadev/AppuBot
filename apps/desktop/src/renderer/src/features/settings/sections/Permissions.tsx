import { useEffect } from 'react';
import { Bell } from '../../../components/ui/icons';
import { Icon, cn } from '../../../components/ui';
import { COMPUTER_USE, IS_MAC, PLATFORM } from '../../../lib/platform';
import { machineParams, useT } from '../../../lib/i18n';
import { macSettingsOf, useStore } from '../../../lib/store';
import { useCloudLacks } from '../../cloud/useCloudLacks';
import { CheckAgain, PermissionEnd, PermissionRows, refreshComputerStatus } from '../../computer/PermissionRows';
import { turnOnNotifications, useNotificationAccess } from '../../notifications/access';
import { PERMISSIONS_TITLE } from '../nav';
import { ROW_DIVIDERS, SETTINGS_CARD, SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SETTINGS_ROW_TITLE, SettingsGroup } from './shared';

/**
 * What AppuBot needs the system to allow: computer use's grants (macOS) or what it reaches apps through (Windows,
 * Linux), on Computer use, and notifications, on Notifications. Each with its state: Grant/Allow for what's missing,
 * Allowed for what's given. While something is missing, that page's nav row carries a dot.
 */

/** computer use can't run: macOS hasn't granted Accessibility or Screen Recording, or Windows/Linux can't reach apps */
export function useComputerMissing(): boolean {
  return useStore((s) => COMPUTER_USE && !!s.computer?.available && (!s.computer.permissions.accessibility || !s.computer.permissions.screenRecording));
}

/** notifications are on in AppuBot but the OS hides them (or hasn't been asked) */
export function useNotificationsMissing(): boolean {
  const access = useNotificationAccess();
  // this Mac's own switch: it is this Mac that shows them, also for an AppuBot computer's bots
  const wanted = useStore((s) => macSettingsOf(s)?.notifications.desktop ?? false);
  return wanted && (access === 'off' || access === 'not-asked');
}

/** Computer use's grants are missing here (its nav row shows a dot); an AppuBot computer has none of its own to grant. */
export function useComputerPermissionsNeeded(): boolean {
  const computer = useComputerMissing();
  const lacks = useCloudLacks();
  return computer && !lacks.permissions;
}

function NotificationRow() {
  const t = useT();
  const access = useNotificationAccess();
  const ok = access === 'on';
  return (
    <div className={cn(SETTINGS_CARD, ROW_DIVIDERS)}>
      <div className={cn('flex items-center gap-3', SETTINGS_ROW)}>
        <Icon icon={Bell} size={17} className={cn('shrink-0', ok || access === 'unknown' ? 'text-fg-2' : 'text-warning')} />
        <div className="min-w-0 flex-1">
          <div className={SETTINGS_ROW_TITLE}>{t('general.notifications')}</div>
          {access === 'unknown' ? <div className={cn('mt-0.5', SETTINGS_ROW_DESCRIPTION)}>{t('prefs.permissions.notify.unknown', machineParams())}</div> : null}
        </div>
        {ok ? <PermissionEnd state="ok" />
          : access === 'unknown' ? <PermissionEnd state="info" label={t('prefs.permissions.cantTell')} />
            : PLATFORM === 'linux' ? <PermissionEnd state="missing" label={t('prefs.permissions.off')} />
              : <PermissionEnd state="missing" title={t('general.notifications')} action={access === 'not-asked' ? t('prefs.permissions.allow') : t('prefs.permissions.open')} onAction={() => void turnOnNotifications()} />}
      </div>
    </div>
  );
}

/** Computer use › Permissions: what bots reach the computer through, each with its state (Grant for what's missing). */
export function ComputerPermissionsGroup() {
  const t = useT();
  const computerMissing = useComputerMissing();
  const lacks = useCloudLacks();
  useEffect(() => { void refreshComputerStatus(); }, []);
  if (!COMPUTER_USE || lacks.permissions) return null;
  return (
    <SettingsGroup title={PERMISSIONS_TITLE} action={<CheckAgain />} bare>
      <PermissionRows settings />
      {computerMissing && IS_MAC ? (
        <p className="px-4 text-note text-muted">{t('prefs.permissions.restartNote')}</p>
      ) : null}
    </SettingsGroup>
  );
}

/**
 * Notifications › Permissions: whether the system shows this Mac's notifications, while they are on. It is this Mac
 * that shows them, also for an AppuBot computer's bots; where computer use doesn't exist it is what the old
 * Permissions page held, so its links land here (`settingsPageOf`).
 */
export function NotificationPermissionGroup() {
  const wanted = useStore((s) => macSettingsOf(s)?.notifications.desktop ?? false);
  if (!wanted) return null;
  return (
    <SettingsGroup title={PERMISSIONS_TITLE} action={COMPUTER_USE ? undefined : <CheckAgain />} bare>
      <NotificationRow />
    </SettingsGroup>
  );
}
