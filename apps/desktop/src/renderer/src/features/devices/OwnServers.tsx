/**
 * Settings › Devices: the person's own servers, in the devices' own rows; a row opens the server's view, where it is
 * renamed and removed. It updates itself, and its files stay on the person's machine.
 */
import { useEffect, useState } from 'react';
import { ownServers, serverSpecsText, serverState, type ServerState } from '@appubot/chat-core';
import { Button } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { ui } from '../../lib/store';
import { renameComputer, useCloud } from '../cloud/cloudAccount';
import { RemoveServerDialog } from '../cloud/RemoveServer';
import { InfoRow, InnerPage, SettingRow, SettingsGroup } from '../settings/sections/shared';
import { DeviceName, DeviceTile, Row } from './WorkDevices';

const STATE: Record<ServerState, { dot: 'on' | 'offline' | 'paused'; word: string }> = {
  online: { dot: 'on', word: 'devices.state.on' },
  offline: { dot: 'offline', word: 'devices.state.offline' },
  paused: { dot: 'paused', word: 'shared.server.paused' },
};

export function OwnServersGroup({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useT();
  const servers = ownServers(useCloud((s) => s.view));
  if (!servers.length) return null;
  return (
    <SettingsGroup title={t('shared.server.servers')}>
      {servers.map((x) => {
        const { dot, word } = STATE[serverState(x)];
        return <Row key={x.id} kind="server" state={dot} name={x.name} size={x.server ? serverSpecsText(x.server.specs) : ''} word={t(word)} onOpen={() => onOpen(x.id)} />;
      })}
    </SettingsGroup>
  );
}

/** One server's own view, in the page's place. */
export function ServerDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useT();
  const x = ownServers(useCloud((s) => s.view)).find((s) => s.id === id);
  const [removing, setRemoving] = useState(false);
  // removed, here or on another device
  useEffect(() => { if (!x) onBack(); }, [x, onBack]);
  if (!x) return null;
  const { dot, word } = STATE[serverState(x)];
  return (
    <InnerPage face={<DeviceTile kind="server" state={dot} />} title={<DeviceName name={x.name} onSave={async (name) => { await renameComputer(id, name); }} />} onBack={onBack}>
      <SettingsGroup>
        <SettingRow title={t(word)}>
          {dot === 'paused' ? <Button size="sm" variant="primary" onClick={() => ui.openPlans()}>{t('billing.seePlans')}</Button> : null}
        </SettingRow>
        {x.server ? <InfoRow label={t('devices.size')}>{serverSpecsText(x.server.specs)}</InfoRow> : null}
        {x.server?.version ? <InfoRow label={t('prefs.about.version')}>{x.server.version}</InfoRow> : null}
      </SettingsGroup>
      <div className="mt-4 flex px-[var(--st-inset)]">
        <Button size="sm" variant="plain" className="-ms-pad text-danger hover:bg-danger-soft hover:text-danger active:text-danger" onClick={() => setRemoving(true)}>{t('prefs.providers.remove')}</Button>
      </div>
      <RemoveServerDialog server={removing ? { id, name: x.name } : null} onClose={() => setRemoving(false)} />
    </InnerPage>
  );
}
