/**
 * How a page names the computer on screen in a sentence: "this Mac" (lib/platform `THIS_MACHINE`) on this Mac, else
 * the remote computer: "your AppuBot computer", or a team's "Acme Cloud Computer" (chat-core `computerDisplayName`). Settings pages
 * and dialogs that say where something is kept or runs read it, so a cloud computer's pages never say "this Mac".
 */
import { computerDisplayName, getLocale } from '@appubot/chat-core';
import { isSelfHostedTarget } from '@appubot/protocol';
import { THIS_MACHINE } from '../../lib/platform';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { yourComputer } from './names';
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

export function thisComputer(remote: boolean, teamName: string | undefined | null): ThisComputer {
  const name = !remote ? localName() : teamName !== undefined && teamName !== null ? computerDisplayName({ team: teamName }) : yourComputer();
  return { name, cap: name.charAt(0).toUpperCase() + name.slice(1), of: getLocale() === 'en' ? `${name}’s` : name, remote };
}

export function useThisComputer(): ThisComputer {
  const remote = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const teamName = useCloud((s) => (team ? s.view?.teams?.find((t) => t.team.id === team)?.team.name ?? t('cloud.thisComputer.theTeam') : undefined));
  return thisComputer(remote, remote ? teamName : undefined);
}

/**
 * Whether the remote computer on screen is on the newest version (`CloudComputer.fix.upToDate`); undefined on this
 * Mac, or while the account hasn't said (not read yet, a backend from before).
 */
export function useCloudUpToDate(): boolean | undefined {
  const remote = useCloudLink((s) => s.computer === 'cloud');
  const team = useCloudLink((s) => s.team);
  const upToDate = useCloud((s) => (team ? s.view?.teams?.find((t) => t.team.id === team)?.computer : s.view?.computer)?.fix?.upToDate);
  return remote ? upToDate : undefined;
}

/**
 * The computer on screen is a self-hosted one (a VPS, another PC): it pairs phones itself, with a QR carrying its own
 * public addresses, as this computer does (an AppuBot Cloud computer pairs them through the account instead).
 */
export function useSelfHostedOnScreen(): boolean {
  return useCloudLink((s) => s.computer === 'cloud' && isSelfHostedTarget(s.team));
}
