// Settings' pages that are made of several sections (SettingsView.tsx shows them; nav.ts names them). Each section is
// what it is anywhere else: its own rows, its own reads, its own dialogs. A section with an id of its own
// (`SettingsPart id`) is where that id opens the page (lib/store.ts `settingsPageOf`).
import { useMacName } from '../../lib/macName';
import { useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useDataDownloadHere, useDevicesPage } from '../devices/devicesPage';
import { WhatsNewSection } from '../whatsNew/WhatsNew';
import { invitedTeam, transferTitle } from './nav';
import { useSettingsShown } from './shown';
import { AboutCredits, AboutSection } from './sections/About';
import { AccountSection, AccountSignOut } from './sections/Account';
import { ApiSection } from './sections/Api';
import { AppsSection } from './sections/Apps';
import { BackupsSection } from './sections/Backups';
import { ChannelsSection } from './sections/Channels';
import { BotsHomeSection } from './sections/BotsHome';
import { DataDownloadSection } from './sections/DataDownload';
import { DevicesSection } from './sections/Devices';
import { GeneralSection } from './sections/General';
import { GlobalSection } from './sections/Global';
import { HeyAppuSection } from './sections/HeyAppu';
import { ImportSection } from './sections/Import';
import { InstructionsSection } from './sections/Instructions';
import { KeyboardSection } from './sections/Keyboard';
import { ProvidersSection } from './sections/Providers';
import { StorageSection } from './sections/Storage';
import { TeamSection } from './sections/Team';
import { TransferSection } from './sections/Transfer';
import { VaultSection } from './sections/Vault';
import { VoiceSection } from './sections/Voice';
import { SettingsPart, SettingsParts } from './sections/shared';

/** General: the app's language, how it starts and stays up and what it puts on screen, then the window's shortcuts. */
export function GeneralPage() {
  const t = useT();
  const shown = useSettingsShown();
  return (
    <SettingsParts>
      <SettingsPart><GeneralSection /></SettingsPart>
      {shown('keyboard') ? <SettingsPart id="keyboard" title={t('settings.page.keyboard')}><KeyboardSection /></SettingsPart> : null}
    </SettingsParts>
  );
}

/** Account: who is signed in, their computers and their plan, a team's people while on one, and Sign out at the foot. */
export function AccountPage() {
  const t = useT();
  const shown = useSettingsShown();
  // the account menu's Invite teammates names a team: its invite opens again for each one asked for
  const invited = useStore((s) => invitedTeam(s.settingsTarget));
  return (
    <SettingsParts>
      <SettingsPart><AccountSection /></SettingsPart>
      {shown('team') ? <SettingsPart id="team" title={t('settings.page.team')}><TeamSection key={invited ?? ''} /></SettingsPart> : null}
      <SettingsPart><AccountSignOut /></SettingsPart>
    </SettingsParts>
  );
}

/** Bots: what every bot takes unless it has its own, what they all know and are told, and the agents they run on. */
export function BotsPage() {
  return (
    <SettingsParts>
      <SettingsPart id="global"><GlobalSection /></SettingsPart>
      <SettingsPart id="instructions"><InstructionsSection /></SettingsPart>
      <SettingsPart id="providers"><ProvidersSection /></SettingsPart>
    </SettingsParts>
  );
}

/** Voice: calls and speech, then Hey Appu where it runs. */
export function VoicePage() {
  const t = useT();
  const shown = useSettingsShown();
  return (
    <SettingsParts>
      <SettingsPart><VoiceSection /></SettingsPart>
      {shown('heyAppu') ? <SettingsPart id="heyAppu" title={t('settings.page.heyAppu')}><HeyAppuSection /></SettingsPart> : null}
    </SettingsParts>
  );
}

/** Devices, where it is a page (devicesPage.ts): those the person's bots work on, then the places signed in. */
export function DevicesPage() {
  return <SettingsParts><SettingsPart id="devices"><DevicesSection /></SettingsPart></SettingsParts>;
}

/** Connections: what bots reach (apps, the Vault's logins) and what reaches them (chat channels, paired devices, the API). */
export function ConnectionsPage() {
  const t = useT();
  const shown = useSettingsShown();
  const devicesPage = useDevicesPage();
  return (
    <SettingsParts>
      <SettingsPart id="apps" title={t('settings.page.apps')}><AppsSection /></SettingsPart>
      <SettingsPart id="vault" title={t('settings.page.vault')}><VaultSection /></SettingsPart>
      <SettingsPart id="channels" title={t('settings.page.channels')}><ChannelsSection /></SettingsPart>
      {devicesPage ? null : <SettingsPart id="devices" title={t('settings.page.devices')}><DevicesSection /></SettingsPart>}
      {shown('api') ? <SettingsPart id="api" title={t('settings.page.api')}><ApiSection /></SettingsPart> : null}
    </SettingsParts>
  );
}

/** Data: what is kept and for how long, backups (or, where there are none, all of it to download), and bots brought in from another assistant or from this Mac. */
export function DataPage() {
  const t = useT();
  const shown = useSettingsShown();
  const download = useDataDownloadHere();
  const macName = useMacName();
  return (
    <SettingsParts>
      <SettingsPart id="storage" title={t('settings.page.storage')}><StorageSection /></SettingsPart>
      {shown('backups') ? <SettingsPart id="backups" title={t('settings.page.backups')}><BackupsSection /></SettingsPart> : null}
      {download ? <SettingsPart><DataDownloadSection /></SettingsPart> : null}
      <SettingsPart><BotsHomeSection /></SettingsPart>
      <SettingsPart id="import" title={t('settings.page.import')}><ImportSection /></SettingsPart>
      {/* its title names the Mac the bots come from */}
      {shown('transfer') ? <SettingsPart id="transfer" title={transferTitle(macName)}><TransferSection /></SettingsPart> : null}
    </SettingsParts>
  );
}

/** About: the version and its update, where AppuBot lives outside the app, what each update brought, and the credits at the foot. */
export function AboutPage() {
  const t = useT();
  return (
    <SettingsParts>
      <SettingsPart><AboutSection /></SettingsPart>
      <SettingsPart id="whats-new" title={t('settings.page.whats-new')}><WhatsNewSection /></SettingsPart>
      <SettingsPart><AboutCredits /></SettingsPart>
    </SettingsParts>
  );
}
