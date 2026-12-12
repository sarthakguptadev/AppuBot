import { Cloud, Laptop, Server } from '../../components/ui/icons';
import { Icon, Spinner, cn } from '../../components/ui';
import { useMacName, useThisMacLabel } from '../../lib/macName';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { teamTint, unreadChats, workingClouds } from '@appubot/chat-core';
import { useMemo } from 'react';
import { useStore } from '../../lib/store';
import { useRosters } from './rosters';
import { useServerChecks } from './serverCheck';
import { useHeldFor } from '../../lib/connectionQuiet';
import { IS_WEB } from '../../lib/platform';
import { computerList, type ComputerEntry, type ComputerList } from './computers';
import { useAttention } from './attention';

/**
 * A cloud computer, drawn like This Mac's laptop: a cloud, a team's in its colour (`teamTint`, kept subtle: the icon
 * alone; one more computer of the person's own wears the colour of its own name the same way, their first stays
 * plain), amber on hold or suspended.
 */
export function CloudMark({ team, size, warn, quiet }: { team?: string; size: number; warn?: boolean; quiet?: boolean }) {
  return (
    <span className={cn('flex shrink-0', warn ? 'text-warning' : !team && (quiet ? 'text-muted' : 'text-fg-2'))} style={!warn && team ? { color: teamTint(team) } : undefined}>
      <Icon icon={Cloud} size={size} />
    </span>
  );
}

/** One of the person's own servers: a server's lines in the quiet colour, dimmed while it is out of reach, amber while paused. */
export function ServerMark({ size, warn, offline, quiet }: { size: number; warn?: boolean; offline?: boolean; quiet?: boolean }) {
  return (
    <span className={cn('flex shrink-0', warn ? 'text-warning' : offline ? 'text-muted opacity-60' : quiet ? 'text-muted' : 'text-fg-2')}>
      <Icon icon={Server} size={size} />
    </span>
  );
}

/** A computer's icon: this Mac's laptop, a cloud for a cloud computer (a team's in its colour), a server's for a server, a spinner while it's being set up or switched to; `quiet`: in the muted colour rather than the secondary one. */
export function ComputerIcon({ c, size, busy, quiet }: { c: ComputerEntry; size: number; busy?: boolean; quiet?: boolean }) {
  if (busy || c.pending) return <Spinner size={size - 2} className="shrink-0 text-muted" />;
  if (c.kind === 'local') return <Icon icon={Laptop} size={size} className={cn('shrink-0', quiet && 'text-muted')} />;
  if (c.server) return <ServerMark size={size} warn={c.warn} offline={c.server === 'offline'} quiet={quiet} />;
  return <CloudMark team={c.team ? c.teamName : undefined} size={size} warn={c.warn} quiet={quiet} />;
}

export interface Computers extends ComputerList {
  /** switching (pairing) to another computer: its icon spins */
  switching: boolean;
}

/**
 * The computers to switch between (`computerList`) from the app's state: this Mac by its own name (`useMacName`; the
 * web build, which has no bots of its own, leaves itself out while a cloud computer can work, unless the one on screen
 * has been out of reach for a while or refuses this one, so it is never a dead end), the cloud computers the account has.
 */
export function useComputers(): Computers {
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  const computer = useCloudLink((s) => s.computer);
  const team = useCloudLink((s) => s.team);
  const switching = useCloudLink((s) => s.switching);
  const conn = useCloudLink((s) => s.conn);
  const onCloud = computer === 'cloud';
  const macName = useMacName();
  const macShort = useThisMacLabel();
  const needs = useAttention((s) => s.needs);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  const late = useHeldFor(onCloud && conn !== 'connected') || (onCloud && (conn === 'unauthorized' || conn === 'incompatible'));
  const webOnCloud = IS_WEB && supported !== false && workingClouds(view).length > 0;
  const listsMac = !webOnCloud || !onCloud || late;
  const checks = useServerChecks((s) => s.checks);
  const lists = useRosters((s) => s.lists);
  const marks = useStore((s) => s.unread);
  // each server's chats with a reply not seen, from what the sidebar lists of it (rosters.ts) and the window's marks
  const unread = useMemo(() => Object.fromEntries(Object.entries(lists).filter(([k]) => k.startsWith('server:')).map(([k, r]) => [k, unreadChats(r.threads, marks)])), [lists, marks]);
  const list = computerList({ view, supported, computer, team, macName, macShort, listsMac, needs, addRefusedAt, checks, unread });
  return { ...list, switching };
}
