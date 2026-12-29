import { useEffect } from 'react';
import type { Settings } from '@appubot/protocol';
import { Badge, Switch } from '../../../components/ui';
import { PLATFORM } from '../../../lib/platform';
import { machineParams, t, useT } from '../../../lib/i18n';
import { useStore } from '../../../lib/store';
import { refreshComputerStatus } from '../../computer/PermissionRows';
import { WORK_IN_BACKGROUND_TITLE } from '../nav';
import { ComputerPermissionsGroup } from './Permissions';
import { useCloudLacks } from '../../cloud/useCloudLacks';
import { useDevicesCloud } from '../../devices/devicesPage';
import { InfoRow, SectionLoading, SettingRow, SettingsGroup, updateSettings } from './shared';

type ComputerSettings = Settings['computer'];
const BACKEND_LABEL = { 'cua-driver': 'prefs.computer.backend.cua', native: 'prefs.computer.backend.native', none: 'prefs.computer.backend.none' } as const;
/** Linux draws the cursor only on X11 desktops that composite, and can't keep it out of screenshots */
const cursorDescription = (): string => (PLATFORM === 'linux' ? t('prefs.computer.cursor.desc.linux') : t('prefs.computer.cursor.desc'));

function updateComputer(current: ComputerSettings, patch: Partial<ComputerSettings>): void {
  void updateSettings({ computer: { ...current, ...patch } });
}

export function ComputerUseSection() {
  const t = useT();
  const settings = useStore((s) => s.settings);
  const status = useStore((s) => s.computer);
  // the cloud computer draws no cursor and has no system permissions to give (SystemInfo.cloud)
  const lacks = useCloudLacks();
  // a computer there is made as a bot needs it: none up is no fault, and its screen is watched another way
  const onDemand = useDevicesCloud();

  useEffect(() => { void refreshComputerStatus(); }, []);

  if (!settings) return <SectionLoading />;
  const c = settings.computer;

  return (
    <div className="space-y-6">
      <SettingsGroup>
        <SettingRow title={t('prefs.computer.allow')} description={t('prefs.computer.allow.desc')}>
          <Switch label={t('prefs.computer.allow')} checked={c.enabled} onChange={(enabled) => updateComputer(c, { enabled })} />
        </SettingRow>
        {onDemand ? null : (
          <SettingRow title={t('prefs.computer.liveView')} description={t('prefs.computer.liveView.desc')}>
            <Switch label={t('prefs.computer.liveView')} checked={c.liveView} disabled={!c.enabled} onChange={(liveView) => updateComputer(c, { liveView })} />
          </SettingRow>
        )}
        {/* your AppuBot computer: the bots always work on its real screen (it is theirs); people step in with live view's Take control */}
        {lacks.background ? null : (
          <SettingRow title={WORK_IN_BACKGROUND_TITLE} description={t('prefs.computer.background.desc', machineParams())}>
            <Switch label={WORK_IN_BACKGROUND_TITLE} checked={c.background} disabled={!c.enabled} onChange={(background) => updateComputer(c, { background })} />
          </SettingRow>
        )}
        {lacks.agentCursor ? null : (
          <SettingRow title={t('prefs.computer.cursor')} description={cursorDescription()}>
            <Switch label={t('prefs.computer.cursor')} checked={c.agentCursor} disabled={!c.enabled} onChange={(agentCursor) => updateComputer(c, { agentCursor })} />
          </SettingRow>
        )}
        <SettingRow title={t('prefs.computer.quick')} description={t('prefs.computer.quick.desc')}>
          <Switch label={t('prefs.computer.quick')} checked={c.quick} disabled={!c.enabled} onChange={(quick) => updateComputer(c, { quick })} />
        </SettingRow>
      </SettingsGroup>

      <ComputerPermissionsGroup />

      {status && !status.available && !onDemand ? <SettingsGroup title={t('prefs.computer.status')}>
        <InfoRow label={t('prefs.computer.backend')}>
          {status ? t(BACKEND_LABEL[status.backend]) : '-'}
        </InfoRow>
        <InfoRow label={t('prefs.computer.available')}>
          {status ? (status.available ? <Badge tone="success">{t('prefs.computer.ready')}</Badge> : <Badge tone="warning">{t('prefs.computer.unavailable')}</Badge>) : '-'}
        </InfoRow>
        {status?.screen ? (
          <InfoRow label={t('prefs.computer.screen')} mono>
            {status.screen.width} × {status.screen.height} @{status.screen.scale}x
          </InfoRow>
        ) : null}
        {status ? (
          <InfoRow label={t('prefs.computer.activity')}>
            {status.paused ? <Badge tone="warning">{t('prefs.computer.paused')}</Badge> : status.busy ? <Badge tone="accent">{t('prefs.computer.inUse')}</Badge> : <Badge tone="neutral">{t('prefs.computer.idle')}</Badge>}
          </InfoRow>
        ) : null}
      </SettingsGroup> : null}
    </div>
  );
}
