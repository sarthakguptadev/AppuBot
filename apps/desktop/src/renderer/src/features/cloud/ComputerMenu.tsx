import { Check, ChevronsUpDown, Cloud, Laptop, Plus } from '../../components/ui/icons';
import { Icon, Menu, Spinner, cn, type MenuItem } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useMacName } from '../../lib/macName';
import { useCloud } from './cloudAccount';
import { useCloudLink } from './cloudClient';
import { cloudText, listsThisComputer, teamTint } from '@appubot/chat-core';
import { useHeldFor } from '../../lib/connectionQuiet';
import { useCloudOnly } from './cloudOnly';
import { addCloudComputer, computerList, pickComputer, type ComputerEntry, type ComputerList } from './computers';
import { targetName } from './cloudView';

/** the "Add a cloud computer" row's icon: a plus in a tile's outline */
function AddComputerIcon() {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted shadow-[inset_0_0_0_1.25px_currentColor]">
      <Icon icon={Plus} size={10} strokeWidth={2.5} />
    </span>
  );
}

/**
 * A cloud computer, drawn like This Mac's laptop: a cloud, a team's in its colour (`teamTint`, kept subtle: the icon
 * alone), amber on hold or suspended.
 */
export function CloudMark({ team, size, warn }: { team?: string; size: number; warn?: boolean }) {
  return (
    <span className={cn('flex shrink-0', warn ? 'text-warning' : !team && 'text-fg-2')} style={!warn && team ? { color: teamTint(team) } : undefined}>
      <Icon icon={Cloud} size={size} />
    </span>
  );
}

/** A computer's icon: this Mac's laptop, a cloud for a cloud computer (a team's in its colour), a spinner while it's being set up or switched to. */
export function ComputerIcon({ c, size, busy }: { c: ComputerEntry; size: number; busy?: boolean }) {
  if (busy || c.pending) return <Spinner size={size - 2} className="shrink-0 text-muted" />;
  if (c.kind === 'local') return <Icon icon={Laptop} size={size} className="shrink-0" />;
  return <CloudMark team={c.team ? c.teamName : undefined} size={size} warn={c.warn} />;
}

export interface Computers extends ComputerList {
  /** the computer on screen's name */
  label: string;
  /** switching (pairing) to another computer: its icon spins */
  switching: boolean;
  /** a cloud computer is on screen */
  onCloud: boolean;
}

/**
 * The computers to switch between (`computerList`) from the app's state: this Mac by its own name (`useMacName`; left
 * out while "Only in the cloud" holds: chat-core `listsThisComputer`, unless the cloud computer on screen has been out
 * of reach for a while or refuses this one, so it is never a dead end), the cloud computers the account has.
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
  const cloudOnly = useCloudOnly();
  const late = useHeldFor(onCloud && conn !== 'connected') || (onCloud && (conn === 'unauthorized' || conn === 'incompatible'));
  const listsMac = listsThisComputer({ inEffect: cloudOnly.inEffect, onThis: !onCloud, late });
  const list = computerList({ view, supported, computer, team, macName, listsMac });
  return { ...list, label: onCloud ? targetName(view, team) : macName, switching, onCloud };
}

/**
 * Settings' own switcher (the head of its per-computer half): a full-width row with the whole name of the computer on
 * screen, its menu the same computers the sidebar's rail shows, a check on the one on screen, and Add a cloud computer
 * where the person has no plan of their own. Nothing where there is only this computer.
 */
export function ComputerMenu() {
  const t = useT();
  const { computers, canAdd, label, switching, onCloud } = useComputers();
  const current = computers.find((c) => c.current);
  const check = (on: boolean) => <Icon icon={Check} size={14} className={cn('shrink-0 text-fg', on ? '' : 'invisible')} />;
  const items: (MenuItem | 'separator')[] = [
    ...computers.map((c): MenuItem => ({
      label: c.name,
      ...(c.kind === 'local' ? { icon: Laptop } : { leading: <ComputerIcon c={c} size={16} busy={switching && c.current} /> }),
      current: c.current,
      disabled: c.pending,
      onSelect: () => pickComputer(c),
      hint: c.pending ? undefined : check(c.current),
    })),
    ...(canAdd ? [{ label: cloudText('addComputer'), leading: <AddComputerIcon />, onSelect: addCloudComputer }] : []),
  ];
  // this computer alone, and no cloud computer to add (or, only in the cloud, one cloud computer): nothing to switch between
  if (items.length < 2) return null;
  const mark = switching ? <Spinner size={15} className="shrink-0 text-muted" />
    : current?.kind === 'cloud' ? <ComputerIcon c={current} size={16} />
      : <Icon icon={onCloud ? Cloud : Laptop} size={16} className="shrink-0 text-fg-2" />;
  return (
    <Menu
      align="start"
      className="min-w-[252px] whitespace-nowrap"
      anchorClassName="flex w-full min-w-0"
      items={items}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label={t('cloud.menu.settingsFor', { name: label })}
          className={cn(
            // Settings' nav row (SettingsView), with a hairline round it: it picks whose settings these are
            'no-drag flex h-8 w-full min-w-0 items-center gap-2 rounded-[10px] pe-2 ps-[9px] text-start outline-none shadow-[inset_0_0_0_1px_var(--st-field-edge)]',
            'hover:bg-[var(--st-hover)] focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', p['aria-expanded'] && 'bg-[var(--st-selected)] hover:bg-[var(--st-selected)]',
          )}
        >
          {mark}
          <span className="min-w-0 flex-1 truncate text-[15px] text-fg">{label}</span>
          <Icon icon={ChevronsUpDown} size={14} className="shrink-0 text-muted" />
        </button>
      )}
    />
  );
}
