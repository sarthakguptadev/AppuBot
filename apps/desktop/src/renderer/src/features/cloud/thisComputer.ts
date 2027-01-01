/**
 * How a page names the computer on screen in a sentence: "this Mac" (lib/platform `THIS_MACHINE`) on this Mac, else
 * the remote computer: "your AppuBot computer", "AppuBot Cloud" where the person's bots have no computer of their own, or a
 * team's "Acme Cloud Computer" (chat-core `computerDisplayName`). Settings pages
 * and dialogs that say where something is kept or runs read it, so a cloud computer's pages never say "this Mac".
 */
import { computerDisplayName, computerOfSlot, getLocale, serverOfSlot, viewOfSlot, type WhoseComputer } from '@appubot/chat-core';
import { THIS_MACHINE } from '../../lib/platform';
import { cloudItself } from './cloudView';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { CLOUD_ITSELF, yourComputer } from './names';
import { t } from '../../lib/i18n';

export interface ThisComputer {
  /** mid-sentence: "this Mac", "your AppuBot computer", "Acme Cloud Computer" */
  name: string;
  /** at the start of a sentence */
  cap: string;
  /** possessive in English: "this Mac’s", "your AppuBot computer’s", "Acme Cloud Computer’s"; other languages get `name` */
  of: string;
  /** the computer on screen isn't this one */
  remote: boolean;
}

/** "this Mac" in the interface's language (lib/platform's THIS_MACHINE is English) */
function localName(): string {
  if (THIS_MACHINE === 'this Mac') return t('machine.thisMac');
  if (THIS_MACHINE === 'this PC') return t('machine.thisPc');
  return t('machine.thisComputer');
}

export function thisComputer(remote: boolean, teamName: string | undefined | null, /** one more computer of the person's own: its name */ named?: string, /** the person's own bots have no computer of their own */ cloudItself = false): ThisComputer {
  const name = !remote ? localName() : named ? named : teamName !== undefined && teamName !== null ? computerDisplayName({ team: teamName }) : cloudItself ? CLOUD_ITSELF : yourComputer();
  return { name, cap: name.charAt(0).toUpperCase() + name.slice(1), of: getLocale() === 'en' ? `${name}’s` : name, remote };
}

export function useThisComputer(): ThisComputer {
  const remote = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  // one more of the person's own, or their server
  const extra = computerOfSlot(team) ?? serverOfSlot(team);
  const named = useCloud((s) => (extra ? s.view?.computers?.find((c) => c.id === extra)?.name : undefined));
  const teamName = useCloud((s) => (team && !extra ? s.view?.teams?.find((t) => t.team.id === team)?.team.name ?? t('cloud.thisComputer.theTeam') : undefined));
  const itself = useCloud((s) => !team && cloudItself(s.view));
  return thisComputer(remote, remote ? teamName : undefined, remote ? named : undefined, itself);
}

/**
 * Whose computer the one on screen is, for its own warnings (chat-core `machineAlertText`); null for a server the
 * account doesn't list (not read yet, or removed), which has no name here.
 */
export function whoseComputer(): WhoseComputer | null {
  const { computer, team } = useCloudLink.getState();
  if (computer !== 'cloud') return 'here';
  const { view } = useCloud.getState();
  const extra = computerOfSlot(team) ?? serverOfSlot(team);
  const name = extra ? view?.computers?.find((c) => c.id === extra)?.name : team ? computerDisplayName({ team: view?.teams?.find((x) => x.team.id === team)?.team.name }) : undefined;
  return name ? { name } : serverOfSlot(team) ? null : 'cloud';
}

/**
 * Whether the remote computer on screen is on the newest version (`CloudComputer.fix.upToDate`); undefined on this
 * Mac, or while the account hasn't said (not read yet, a backend from before).
 */
export function useCloudUpToDate(): boolean | undefined {
  const remote = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const upToDate = useCloud((s) => viewOfSlot(s.view, team)?.computer?.fix?.upToDate);
  return remote ? upToDate : undefined;
}
