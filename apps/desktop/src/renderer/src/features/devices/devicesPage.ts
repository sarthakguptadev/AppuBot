/**
 * Whether Settings has Devices as a page of its own: with a cloud on screen whose bots have no computer of their own,
 * where the person adds devices for them. On this computer, on a server of the person's and on a cloud computer it
 * stays a section of Connections, the places signed in.
 */
import type { CloudAccountView } from '@appubot/protocol';
import { planPaused } from '@appubot/chat-core';
import { setBackupsHere, setDataDownloadHere, setDevicesPage, setLiveViewHere } from '../../lib/store';
import { brainComputerView, useBrainComputer } from '../brain/brainSandbox';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { useWorkDevices } from './deviceStore';

/** Such a cloud is on screen. */
export function useDevicesCloud(): boolean {
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  return useBrainComputer(useCloudLink((s) => s.team)) && onCloud;
}

/** It says it has devices (`WORK_DEVICES_FEATURE`): until then nothing of the page shows. */
export function useDevicesPage(): boolean {
  const cloud = useDevicesCloud();
  return useWorkDevices((s) => s.supported) && cloud;
}

/** Such a cloud, or the person's own stopped by its plan (a payment on hold, the plan over): it makes no backups. */
const noBackups = (onCloud: boolean, itself: boolean, v: CloudAccountView | null | undefined, team?: string): boolean => onCloud && (itself || (!team && !!planPaused(v)));
export function useNoBackups(): boolean {
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const itself = useBrainComputer(team);
  return useCloud((s) => noBackups(onCloud, itself, s.view, team));
}

/** the person's own, or one they are an admin of: anyone else on it is refused the file */
const mayTakeAll = (v: CloudAccountView | null | undefined, team?: string): boolean => !team || !!v?.teams?.find((x) => x.team.id === team)?.team.canManage;

/** Its data is downloaded from Settings (features/settings/dataDownload.ts), as it has no backups to download. */
export function useDataDownloadHere(): boolean {
  const team = useCloudLink((s) => s.team);
  const may = useCloud((s) => mayTakeAll(s.view, team));
  return useNoBackups() && may;
}

const devicesCloud = (): boolean => {
  const { computer, team } = useCloudLink.getState();
  return computer === 'cloud' && brainComputerView(useCloud.getState().view, team);
};
setDevicesPage(() => devicesCloud() && useWorkDevices.getState().supported);
setLiveViewHere(() => !devicesCloud());
// its computers keep nothing, so there is nothing to back up or restore
const backedUp = (): boolean => {
  const { computer, team } = useCloudLink.getState();
  const v = useCloud.getState().view;
  return !noBackups(computer === 'cloud', brainComputerView(v, team), v, team);
};
setBackupsHere(backedUp);
setDataDownloadHere(() => !backedUp() && mayTakeAll(useCloud.getState().view, useCloudLink.getState().team));
