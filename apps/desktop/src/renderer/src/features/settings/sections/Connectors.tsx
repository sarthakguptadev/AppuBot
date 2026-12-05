import { useState } from 'react';
import { Plus } from '../../../components/ui/icons';
import { Button, Skeleton } from '../../../components/ui';
import { ConnectorDialog, ConnectorRow, type ConnectorStep } from '../../apps/ConnectorDialog';
import { useConnectors, type ConnectorsUnavailable } from '../../apps/connectorsData';
import type { ComputerId } from '../../../lib/gateway';
import { machineParams, t, useT } from '../../../lib/i18n';
import { CONNECTORS_TITLE } from '../nav';
import { SETTINGS_ROW, SETTINGS_ROW_DESCRIPTION, SettingsCard, SettingsGroup } from './shared';

/** What the section says in place of the list when the computer on screen can't have connectors. */
function unavailableText(why: ConnectorsUnavailable, on: ComputerId): string {
  if (why === 'notAllowed') return t('prefs.connectors.notAllowed');
  return on === 'local' ? t('prefs.connectors.restart', machineParams()) : t('prefs.connectors.older');
}

/** Settings › Apps › Custom connectors: the person's own MCP servers, an Add for more, each opening its page. */
export function ConnectorsGroup() {
  const t = useT();
  const { list, loaded, unavailable, on } = useConnectors();
  const [open, setOpen] = useState<ConnectorStep | null>(null);
  return (
    <SettingsGroup
      title={CONNECTORS_TITLE}
      action={<Button size="sm" variant="secondary" icon={Plus} disabled={!!unavailable} onClick={() => setOpen({ kind: 'menu' })}>{t('prefs.common.add')}</Button>}
      bare
    >
      <SettingsCard>
        {list.length ? list.map((c) => <ConnectorRow key={c.id} connector={c} onOpen={() => setOpen({ kind: 'view', id: c.id })} />) : !unavailable && !loaded ? (
          <Skeleton rows={[40]} icon={false} className="px-2 py-1.5" />
        ) : (
          <p className={`${SETTINGS_ROW} ${SETTINGS_ROW_DESCRIPTION}`}>{unavailable ? unavailableText(unavailable, on) : t('prefs.connectors.none')}</p>
        )}
      </SettingsCard>
      {open ? <ConnectorDialog start={open} onClose={() => setOpen(null)} /> : null}
    </SettingsGroup>
  );
}
