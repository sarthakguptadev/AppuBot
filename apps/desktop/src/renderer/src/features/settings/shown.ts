// What Settings shows on the computer on screen: which pages its nav lists, and which sections its pages hold.
import { IS_WEB } from '../../lib/platform';
import { settingsPageOf, useStore, type SettingsSection } from '../../lib/store';
import { useCloud } from '../cloud/cloudAccount';
import { useCloudLink } from '../cloud/cloudClient';
import { useDevicesPage, useNoBackups } from '../devices/devicesPage';
import { useCloudLacks } from '../cloud/useCloudLacks';
import { SHOW_COMPUTER_SETTINGS } from './nav';
import { useHeyAppuShown } from './sections/HeyAppu';

/**
 * Whether a page, or a section of one, shows here: Voice on a cloud computer only once it reads aloud, no Account or
 * Billing without the account service, Team only on a team, Transfer only with an AppuBot computer on screen and the
 * API only without, Backups not on a cloud whose bots have no computer of their own, Shortcuts only with a keyboard,
 * Hey Appu on this computer's own screen. A section shows only where its page does.
 */
export function useSettingsShown(): (id: SettingsSection) => boolean {
  // the cloud computer hears nothing, but one that reads aloud (`VoiceStatus.speaks`) has its voice to pick
  const lacks = useCloudLacks();
  const speaks = useStore((s) => !!s.voice?.speaks);
  // Account and Billing need this Mac's AppuBot account service; Team shows only to people on a team
  const accountOff = useCloud((s) => s.supported === false);
  const onTeam = useCloud((s) => !!s.view?.signedIn && (!!s.view.teams?.length || !!s.view.workspace));
  // Transfer brings bots from this Mac to the AppuBot computer on screen: only there (one way)
  const onCloud = useCloudLink((s) => s.computer === 'cloud');
  // Hey Appu works on this Mac's own screen
  const heyAppu = useHeyAppuShown() && !onCloud && !IS_WEB;
  // a cloud whose bots have no computer of their own: Devices is a page, where one is added for them
  const devicesPage = useDevicesPage();
  const noBackups = useNoBackups();
  return (id) => {
    // a phone or a tablet has no keyboard to set shortcuts for
    if (id === 'keyboard' && IS_WEB && window.matchMedia('(pointer: coarse)').matches) return false;
    const page = settingsPageOf(id);
    if (page === 'computer' && !SHOW_COMPUTER_SETTINGS) return false;
    if (page === 'voice' && lacks.voice && !speaks) return false;
    if ((page === 'account' || page === 'billing') && accountOff) return false;
    if (id === 'workDevices') return devicesPage;
    // its page's own rows; what else the section holds is this computer's
    if (id === 'devices') return !devicesPage;
    if (id === 'team') return onTeam;
    if (id === 'transfer') return onCloud && !IS_WEB;
    if (id === 'api') return !onCloud;
    if (id === 'backups') return !noBackups;
    if (id === 'heyAppu') return heyAppu;
    return true;
  };
}
