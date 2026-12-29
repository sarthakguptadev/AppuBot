/**
 * The computer this app is on, lent to the person's bots in the cloud as one of their devices: any of them may run
 * commands there, use its screen and apps, and read the folders picked here. The link is the one Transfer gives an
 * AppuBot computer (`macLink.*` here, `macFiles.link` there), with one level for every bot (`LAPTOP_BOTS`), which
 * starts on asking. The web app has no computer of its own: `status` stays null.
 */
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { LAPTOP_BOTS, type MacControlStatus, type MacLinkStatus, type WorkDeviceAsks } from '@appubot/protocol';
import { RotateCw } from '../../components/ui/icons';
import { Button } from '../../components/ui';
import { toastCallError } from '../../lib/actions';
import { localGateway } from '../../lib/gateway';
import { t, useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { SettingRow, SettingsGroup } from '../settings/sections/shared';
import { LentFolders } from '../transfer/CarryGroups';
import { linkLaptop } from './deviceStore';

export const useThisLaptop = create<{ status: MacLinkStatus | null }>()(() => ({ status: null }));
const setStatus = (status: MacLinkStatus): void => useThisLaptop.setState({ status });

/** how the link is named here and on the Stop bar until a bot acts, which comes with its own name */
const LINK_NAME = 'AppuBot';

export async function loadThisLaptop(): Promise<void> {
  if (IS_WEB) return;
  try { setStatus(await localGateway().call('macLink.status', {})); } catch { useThisLaptop.setState({ status: null }); }
}

/** Lends it, asking first; answers the new device's id. Nothing is left lent when the cloud doesn't take it. */
export async function addThisLaptop(name: string): Promise<string> {
  const here = localGateway();
  const grant = await here.call('macLink.create', { name: LINK_NAME });
  try {
    await here.call('macLink.setControl', { linkId: grant.id, botId: LAPTOP_BOTS, name: LINK_NAME, level: 'ask' });
    await linkLaptop({ linkId: grant.id, token: grant.token, connectId: grant.connectId, connectKey: grant.connectKey, name, everyBot: true });
  } catch (e) {
    await here.call('macLink.revoke', { id: grant.id }).catch(() => undefined);
    throw e;
  }
  // it was lent before and removed from another device: that link opens nothing any more
  const status = await here.call('macLink.status', {});
  const old = new Set(status.control?.bots.filter((b) => b.botId === LAPTOP_BOTS && b.linkId !== grant.id).map((b) => b.linkId));
  for (const id of old) await here.call('macLink.revoke', { id }).catch(() => undefined);
  await loadThisLaptop();
  return grant.id;
}

export async function controlThisLaptop(linkId: string, level: WorkDeviceAsks): Promise<void> {
  setStatus(await localGateway().call('macLink.setControl', { linkId, botId: LAPTOP_BOTS, name: LINK_NAME, level }));
}

export async function revokeThisLaptop(id: string): Promise<void> { setStatus(await localGateway().call('macLink.revoke', { id })); }

/** On its own view, in the app on it: Resume after Stop, and the folders bots may read. */
export function LaptopFolders() {
  const tr = useT();
  const status = useThisLaptop((s) => s.status);
  const [busy, setBusy] = useState(false);
  // Stop pressed on the bar
  useEffect(() => localGateway().onAny((event, payload) => {
    if (event === 'macLink.control') useThisLaptop.setState((s) => (s.status ? { status: { ...s.status, control: payload as MacControlStatus } } : {}));
  }), []);
  if (!status) return null;
  const act = async (fn: () => Promise<MacLinkStatus>): Promise<void> => {
    setBusy(true);
    try { setStatus(await fn()); } catch (e) { toastCallError(e, t('devices.changeFailed')); } finally { setBusy(false); }
  };
  return (
    <SettingsGroup title={tr('devices.folders')}>
      {status.control?.paused ? (
        <SettingRow title={tr('transfer.control.stopped')}>
          <Button size="sm" variant="secondary" icon={RotateCw} loading={busy} onClick={() => void act(() => localGateway().call('macLink.resumeControl', {}))}>{tr('transfer.control.resume')}</Button>
        </SettingRow>
      ) : null}
      <LentFolders
        mac={status} busy={busy} none={tr('transfer.files.none')}
        onFolders={(folders) => void act(() => localGateway().call('macLink.setFolders', { folders }))}
        onWritable={(folder, on) => void act(() => localGateway().call('macLink.setWritable', { folder, on }))}
      />
    </SettingsGroup>
  );
}
