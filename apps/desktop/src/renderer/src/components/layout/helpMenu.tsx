/**
 * The help menu on the rail's support button (a right-click; a click still opens the support chat): What's new and
 * the latest releases, each with its date, every update, then the ways to reach us: chat, email, and a problem report by
 * email that carries the app's version and system.
 */
import { releaseDate, releaseHeadline, releasesNewestFirst, type ReleaseNotes } from '@appubot/chat-core';
import { ArrowUpRight, Bug, Mail, MessageCircle, Sparkles } from '../ui/icons';
import { MENU_ICON_SIZE, type MenuItems } from '../ui/Menu';
import { t } from '../../lib/i18n';

/** how many releases the menu names */
export const HELP_RELEASES = 3;

/** the longest release headline the menu shows whole, in characters */
export const HELP_HEADLINE = 30;

/** A headline cut to `max` characters at a word's end, with an ellipsis, so the menu stays narrow. */
export function shortHeadline(s: string, max = HELP_HEADLINE): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:·–-]+$/, '')}…`;
}

export interface HelpMenuActions {
  releases: readonly ReleaseNotes[];
  openRelease: (version?: string) => void;
  openAllReleases: () => void;
  chat: () => void;
  email: () => void;
  report: () => void;
}

export function helpMenuItems(a: HelpMenuActions): MenuItems {
  const latest = releasesNewestFirst(a.releases).slice(0, HELP_RELEASES);
  return [
    { label: t('whatsNew.title'), icon: Sparkles, onSelect: () => a.openRelease() },
    ...latest.map((n) => ({
      label: shortHeadline(releaseHeadline(n) || n.version),
      leading: <span aria-hidden style={{ width: MENU_ICON_SIZE }} className="shrink-0" />,
      hint: <span className="ms-4 shrink-0 text-note text-muted">{releaseDate(n.version)}</span>,
      onSelect: () => a.openRelease(n.version),
    })),
    { label: t('whatsNew.all'), icon: ArrowUpRight, onSelect: a.openAllReleases },
    'separator',
    { label: t('nav.account.chat'), icon: MessageCircle, onSelect: a.chat },
    { label: t('nav.account.email'), icon: Mail, onSelect: a.email },
    { label: t('nav.help.report'), icon: Bug, onSelect: a.report },
  ];
}

/** A problem report's email: to us, its subject, and a body that starts with the app's version and system. */
export function problemReportMail(to: string, version: string, system: string): string {
  const body = `\n\n—\nAppuBot ${version} · ${system}`;
  return `mailto:${to}?subject=${encodeURIComponent('AppuBot problem report')}&body=${encodeURIComponent(body)}`;
}
