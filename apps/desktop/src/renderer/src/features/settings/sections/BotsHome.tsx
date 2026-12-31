// Settings › Data, where the person's bots are one list: the way to the cloud for the ones still on this computer, and the way back.
import { Button } from '../../../components/ui';
import { machineParams, useT } from '../../../lib/i18n';
import { ui } from '../../../lib/store';
import { useMayBring } from '../../bring/offer';
import { useMayBringBack } from '../../cloud/oneList';
import { SettingRow, SettingsGroup } from './shared';

export function BotsHomeSection() {
  const t = useT();
  const bring = useMayBring();
  const back = useMayBringBack();
  if (!bring && !back) return null;
  return (
    <SettingsGroup>
      {bring ? <SettingRow title={t('bring.title')}><Button size="sm" variant="secondary" onClick={() => ui.openModal({ kind: 'bring-bots' })}>{t('bring.open')}</Button></SettingRow> : null}
      {back ? <SettingRow title={t('bring.back.title', machineParams())}><Button size="sm" variant="secondary" onClick={() => ui.openModal({ kind: 'bring-back' })}>{t('bring.back.press')}</Button></SettingRow> : null}
    </SettingsGroup>
  );
}
