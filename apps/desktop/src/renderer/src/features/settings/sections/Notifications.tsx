// Settings › Notifications: where AppuBot tells you things (this Mac's desktop, paired phones, the morning digest, plan
// limits), which bots' notices this Mac shows, the levels past which the computer's processor, memory or disk raise
// one (core `MachineAlertsService`), and whether the system lets this Mac show them.
import { intlLocale } from '@appubot/chat-core';
import { type MachineAlerts, type NotifyAbout, type Settings } from '@appubot/protocol';
import { Select, Switch } from '../../../components/ui';
import { getState, macSettingsOf, useStore } from '../../../lib/store';
import { updateMacSettings } from '../../../lib/thisMac';
import { IS_MAC, PLATFORM } from '../../../lib/platform';
import { t, useT } from '../../../lib/i18n';
import { useNotificationAccess } from '../../notifications/access';
import { useThisComputer } from '../../cloud/thisComputer';
import { useMacRowsShown } from '../../cloud/ComputerPicker';
import { NotificationPermissionGroup } from './Permissions';
import { SectionLoading, SettingRow, SettingsGroup, updateSettings } from './shared';

const OS_KEY = IS_MAC ? 'mac' : PLATFORM === 'win32' ? 'win' : 'linux';

/** alert levels in percent (0: off), and each part's row title */
const ALERT_LEVELS = [0, 80, 85, 90, 95];
const ALERT_PARTS = [
  { id: 'cpu', title: 'prefs.usage.machine.cpu' },
  { id: 'memory', title: 'prefs.usage.machine.memory' },
  { id: 'disk', title: 'prefs.usage.machine.disk' },
] as const satisfies readonly { id: keyof MachineAlerts; title: string }[];
const levelLabel = (n: number): string => (n === 0 ? t('prefs.usage.off') : new Intl.NumberFormat(intlLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(n / 100));

export function NotificationsSection() {
  const settings = useStore((s) => s.settings);
  const computer = useThisComputer();
  // with every computer's bots showing and another computer picked, the page is that computer's alone
  const mac = useMacRowsShown();
  if (!settings) return <SectionLoading />;
  return (
    <div className="space-y-6">
      <NotificationsGroup settings={settings} remote={computer.remote} mac={mac} />
      {mac ? <NotifyKindsGroups /> : null}
      {/* a core from before has no levels */}
      {settings.storage?.alerts ? <MachineAlertsGroup storage={settings.storage} /> : null}
      {mac ? <NotificationPermissionGroup /> : null}
    </div>
  );
}

function NotificationsGroup({ settings, remote, mac }: { settings: Settings; remote: boolean; mac: boolean }) {
  const t = useT();
  const access = useNotificationAccess();
  // desktop notifications are this Mac's own switch, whichever computer is on screen: a remote computer shows none of
  // its own, what its bots do is shown by this Mac (the row used to be hidden there); phone notifications are the
  // screen computer's
  const desktop = useStore((s) => macSettingsOf(s)?.notifications.desktop);
  const blocked = !!desktop && (access === 'off' || access === 'not-asked');
  const setDesktop = (on: boolean) => {
    const mac = macSettingsOf(getState());
    if (mac) void updateMacSettings({ notifications: { ...mac.notifications, desktop: on } });
  };
  return (
    // the page's first card, under its title (which is its name)
    <SettingsGroup>
      {desktop === undefined || !mac ? null : <SettingRow
        title={t('general.desktopNotifications')}
        description={blocked
          // when the OS won't show them: on macOS, AppuBot is off (or never allowed) in System Settings › Notifications
          ? <span className="text-warning">{t(`general.notifications.blocked.${OS_KEY}`)}</span>
          : t('general.desktopNotifications.desc')}
      >
        <Switch
          label={t('general.desktopNotifications')}
          checked={desktop}
          onChange={setDesktop}
        />
      </SettingRow>}
      <SettingRow title={t('general.phoneNotifications')} description={t('general.phoneNotifications.desc')}>
        <Switch
          label={t('general.phoneNotifications')}
          checked={settings.notifications.mobile}
          onChange={(mobile) => void updateSettings({ notifications: { ...settings.notifications, mobile } })}
        />
      </SettingRow>
      {/* the morning digest is a notification of this computer's own: one there isn't seen from an AppuBot computer */}
      {remote ? null : <SettingRow title={t('general.digest')} description={t('general.digest.desc')}>
        <Switch
          label={t('general.digest')}
          checked={!!settings.notifications.digest}
          onChange={(digest) => void updateSettings({ notifications: { ...settings.notifications, digest } })}
        />
      </SettingRow>}
      <SettingRow title={t('general.limitAlerts')} description={t('general.limitAlerts.desc')}>
        <Switch
          label={t('general.limitAlerts')}
          checked={settings.notifications.limits !== false}
          onChange={(limits) => void updateSettings({ notifications: { ...settings.notifications, limits } })}
        />
      </SettingRow>
      <SettingRow title={t('general.limitBack')} description={t('general.limitBack.desc')}>
        <Switch
          label={t('general.limitBack')}
          checked={!!settings.notifications.limitBack}
          onChange={(limitBack) => void updateSettings({ notifications: { ...settings.notifications, limitBack } })}
        />
      </SettingRow>
    </SettingsGroup>
  );
}

/** Which bots' notices this computer's desktop notifications cover, while they're on: what needs you, and news. */
const NEEDS_ME: NotifyAbout[] = ['question', 'approval'];
const UPDATES: NotifyAbout[] = ['done', 'failed', 'routine', 'channel', 'group'];

function NotifyKindsGroups() {
  const t = useT();
  const notifications = useStore((s) => macSettingsOf(s)?.notifications);
  if (!notifications?.desktop) return null;
  const off = notifications.off ?? [];
  const set = (kind: NotifyAbout, on: boolean) => {
    const mac = macSettingsOf(getState());
    if (!mac) return;
    const was = mac.notifications.off ?? [];
    void updateMacSettings({ notifications: { ...mac.notifications, off: on ? was.filter((k) => k !== kind) : [...was.filter((k) => k !== kind), kind] } });
  };
  const rows = (kinds: NotifyAbout[]) => kinds.map((kind) => (
    <SettingRow key={kind} title={t(`general.notify.${kind}`)}>
      <Switch label={t(`general.notify.${kind}`)} checked={!off.includes(kind)} onChange={(on) => set(kind, on)} />
    </SettingRow>
  ));
  return (
    <>
      <SettingsGroup title={t('general.notify.needsMe')}>{rows(NEEDS_ME)}</SettingsGroup>
      <SettingsGroup title={t('general.notify.updates')}>{rows(UPDATES)}</SettingsGroup>
    </>
  );
}

/** The levels past which the computer's processor, memory or disk raise a notification. */
function MachineAlertsGroup({ storage }: { storage: Settings['storage'] }) {
  const t = useT();
  return (
    <SettingsGroup title={t('prefs.storage.alerts')}>
      {ALERT_PARTS.map(({ id, title }) => (
        <SettingRow key={id} title={t(title)}>
          <Select aria-label={t(title)} fit value={storage.alerts[id]} onChange={(e) => void updateSettings({ storage: { ...storage, alerts: { ...storage.alerts, [id]: Number(e.target.value) } } })}>
            {[...new Set([...ALERT_LEVELS, storage.alerts[id]])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{levelLabel(n)}</option>)}
          </Select>
        </SettingRow>
      ))}
    </SettingsGroup>
  );
}
