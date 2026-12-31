// Settings › Data, where the person's bots are one list: the way to the cloud for the ones still on this computer, and the way back.
import { Button } from '../../../components/ui';
import { machineParams, useT } from '../../../lib/i18n';
import { ui, useStore } from '../../../lib/store';
import { useBrain } from '../../brain/brainStore';
import { ownPlanWorks } from '@appubot/chat-core';
import { useCloud } from '../../cloud/cloudAccount';
import { useCloudLink } from '../../cloud/cloudClient';
import { oneListOn, realBots, useMayBringBack } from '../../cloud/oneList';
import { MAC, useRosters } from '../../cloud/rosters';
import { SettingRow, SettingsGroup } from './shared';

export function BotsHomeSection() {
  const t = useT();
  const view = useCloud((s) => s.view);
  const ends = useBrain((s) => s.view?.status?.caps?.cloudEndsAt);
  const local = useCloudLink((s) => s.computer === 'local');
  const onScreen = useStore((s) => local && realBots(s.bots).length > 0);
  const away = useRosters((s) => !local && realBots(s.lists[MAC]?.bots ?? []).length > 0);
  const back = useMayBringBack();
  const runs = ownPlanWorks(view) || (typeof ends === 'number' && ends > Date.now());
  const bring = oneListOn(view) && runs && (onScreen || away);
  if (!bring && !back) return null;
  return (
    <SettingsGroup>
      {bring ? <SettingRow title={t('bring.title')}><Button size="sm" variant="secondary" onClick={() => ui.openModal({ kind: 'bring-bots' })}>{t('bring.open')}</Button></SettingRow> : null}
      {back ? <SettingRow title={t('bring.back.title', machineParams())}><Button size="sm" variant="secondary" onClick={() => ui.openModal({ kind: 'bring-back' })}>{t('bring.back.press')}</Button></SettingRow> : null}
    </SettingsGroup>
  );
}
