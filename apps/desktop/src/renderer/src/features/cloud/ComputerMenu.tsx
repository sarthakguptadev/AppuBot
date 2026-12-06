import { Check, ChevronsUpDown, Cloud, HardDrive, Laptop, Plus } from '../../components/ui/icons';
import { useEffect, type ReactNode } from 'react';
import { isSelfHostedTarget, selfHostedTarget } from '@appubot/protocol';
import { checkSelfHosted, loadSelfHosted, useSelfHosted } from './selfHosted';
import { Icon, Menu, Spinner, cn, type MenuItem } from '../../components/ui';
import { UnreadCount } from '../../components/layout/ThreadList';
import { useT } from '../../lib/i18n';
import { useMacName } from '../../lib/macName';
import { ui } from '../../lib/store';
import { BILLING_PLANS_TITLE, settingAnchorId } from '../settings/nav';
import { paywallStart, useCloud } from './cloudAccount';
import { switchComputer, useCloudLink } from './cloudClient';
import { cloudText, listsThisComputer, teamTint } from '@appubot/chat-core';
import { useHeldFor } from '../../lib/connectionQuiet';
import { useCloudOnly } from './cloudOnly';
import { cloudPhase, cloudTargets, hasPersonalPlan, ownComputerName, targetName, type CloudTarget } from './cloudView';

/** the "Add a cloud computer" row's icon: a plus in a tile's outline */
function AddComputerIcon() {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted shadow-[inset_0_0_0_1.25px_currentColor]">
      <Icon icon={Plus} size={10} strokeWidth={2.5} />
    </span>
  );
}

/** how a remote computer answers: green connected, amber slow or connecting, red unreachable (grey: not asked yet) */
export type Reach = 'up' | 'slow' | 'down' | 'unknown';
/** an answer slower than this reads as slow */
const SLOW_MS = 1500;
const REACH_DOT: Record<Reach, string> = { up: 'bg-success', slow: 'bg-warning', down: 'bg-danger', unknown: 'bg-[color-mix(in_srgb,var(--ab-fg)_30%,transparent)]' };

/** The dot on a remote computer's icon; it breathes while connecting. */
function ReachDot({ reach, className }: { reach: Reach; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('absolute size-2 rounded-full ring-2 ring-[var(--ab-popover)] transition-colors duration-300', REACH_DOT[reach], reach === 'slow' && 'animate-pulse', className ?? '-end-0.5 -bottom-0.5')}
    />
  );
}

/** A computer's icon with its reach dot. */
function WithDot({ icon, reach }: { icon: ReactNode; reach: Reach | null }) {
  return <span className="relative flex shrink-0">{icon}{reach ? <ReachDot reach={reach} /> : null}</span>;
}

/**
 * A cloud computer in the switcher, drawn like This Mac's laptop: a cloud, a team's in its colour (`teamTint`, kept
 * subtle: the icon alone), amber on hold or suspended.
 */
function CloudMark({ team, size, warn }: { team?: string; size: number; warn?: boolean }) {
  return (
    <span className={cn('flex shrink-0', warn ? 'text-warning' : !team && 'text-fg-2')} style={!warn && team ? { color: teamTint(team) } : undefined}>
      <Icon icon={Cloud} size={size} />
    </span>
  );
}

/**
 * The sidebar's computer picker (plan §4.3), a round button at its foot beside Connect apps (2026-11-27), always
 * there: the icon alone of the computer on screen (this Mac's laptop, a cloud for the person's own cloud computer, a
 * team's in its colour; a spinner while switching), no name (the owner's call, 2026-11-17; the name is its label and in
 * the menu). Its menu: this Mac by its own name (`useMacName`; left out while "Only in the cloud" holds: chat-core
 * `listsThisComputer`), the person's own cloud computer (once they have a plan of their own; greyed while it's being
 * set up), each team's shared computer (§6.11, its cloud in the team's colour), else "Add a cloud computer" (no plan
 * of their own: Billing's plan cards, Personal), a check on the one on screen (no state beside it: only on hold or
 * suspended turns its cloud amber). No "Settings…" (the owner's call, 2026-11-24).
 */
export function ComputerMenu({ inSettings = false, rail = false }: {
  /** in the activity bar, at the window's left edge: the menu opens toward the window */
  rail?: boolean;
  /**
   * Settings' own switcher (the head of its per-computer half): a full-width row with the whole name, the same
   * computers to pick from. Nothing where there is only this computer.
   */
  inSettings?: boolean;
} = {}) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported);
  const computer = useCloudLink((s) => s.computer);
  const team = useCloudLink((s) => s.team);
  const switching = useCloudLink((s) => s.switching);
  const onCloud = computer === 'cloud';
  const targets = supported ? cloudTargets(view) : [];
  const own = targets.find((t) => !t.team);
  const teams = targets.filter((t) => !!t.team);
  // a plan of their own whose computer isn't ready yet (being set up): listed, greyed
  const ownPending = !own && supported !== false && hasPersonalPlan(view) && cloudPhase(view) === 'provisioning';
  const addOwn = supported !== false && !own && !ownPending && !hasPersonalPlan(view);
  // a spinner only while switching (pairing); waking or connecting says nothing (lib/connectionQuiet.ts)
  const busy = switching;
  const macName = useMacName();
  // self-hosted computers (a VPS, another PC): listed after the cloud ones, then "Add a computer…" (SelfHostedDialog)
  const selfHosted = useSelfHosted((s) => s.computers);
  const selfSupported = useSelfHosted((s) => s.supported);
  const status = useSelfHosted((s) => s.status);
  const waiting = useSelfHosted((s) => s.unread);
  const waitingElsewhere = Object.entries(waiting).filter(([target]) => !(onCloud && team === target)).reduce((n, [, c]) => n + c, 0);
  // whether each self-hosted computer answers: asked now and every half minute (a health line each, nothing more)
  useEffect(() => {
    void loadSelfHosted().then(() => checkSelfHosted());
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void checkSelfHosted(); }, 30_000);
    return () => clearInterval(timer);
  }, []);
  const onSelf = onCloud && isSelfHostedTarget(team);
  const label = onSelf ? (selfHosted.find((c) => selfHostedTarget(c.id) === team)?.name ?? team!) : onCloud ? targetName(view, team) : macName;
  const shown = targets.find((t) => onCloud && t.team === team);
  // "Only in the cloud" (Settings › Account): this computer leaves the list, unless the cloud computer on screen has
  // been out of reach for a while (or refuses this one), so it is never a dead end
  const cloudOnly = useCloudOnly();
  const conn = useCloudLink((s) => s.conn);
  const late = useHeldFor(onCloud && conn !== 'connected') || (onCloud && (conn === 'unauthorized' || conn === 'incompatible'));
  const listsMac = listsThisComputer({ inEffect: cloudOnly.inEffect, onThis: !onCloud, late });
  /** the computer on screen: how its client is; another self-hosted one: how its health line answered */
  const reachOf = (target: string, self: boolean): Reach | null => {
    if (onCloud && team === target) return conn === 'connected' ? 'up' : conn === 'connecting' || conn === 'reconnecting' || conn === 'idle' ? 'slow' : 'down';
    if (!self) return null;
    const s = status[target.slice('self:'.length)];
    return !s ? 'unknown' : !s.up ? 'down' : (s.ms ?? 0) > SLOW_MS ? 'slow' : 'up';
  };

  const check = (on: boolean) => <Icon icon={Check} size={14} className={cn('shrink-0 text-fg', on ? '' : 'invisible')} />;
  const row = (t: CloudTarget): MenuItem => {
    const on = onCloud && t.team === team;
    return {
      label: t.name,
      leading: switching && on ? <Spinner size={14} className="shrink-0 text-muted" /> : <WithDot icon={<CloudMark team={t.team ? (t.teamName ?? t.name) : undefined} size={16} warn={t.warn} />} reach={on ? reachOf(t.team ?? '', false) : null} />,
      current: on,
      onSelect: () => void switchComputer('cloud', t.team),
      hint: check(on),
    };
  };
  const addComputer = () => {
    paywallStart.kind = 'personal';
    ui.openSettings('billing', settingAnchorId(BILLING_PLANS_TITLE));
  };
  // the computers first (this one, the cloud ones, the self-hosted ones), then what adds one, below a line
  const computers: MenuItem[] = [
    ...(listsMac ? [{ label: macName, icon: Laptop, current: !onCloud, onSelect: () => void switchComputer('local'), hint: check(!onCloud) }] : []),
    ...(own ? [row(own)] : []),
    ...(ownPending ? [{ label: ownComputerName(view), leading: <Spinner size={14} className="shrink-0 text-muted" />, disabled: true, onSelect: () => {} }] : []),
    ...teams.map(row),
    ...selfHosted.map((c): MenuItem => {
      const target = selfHostedTarget(c.id);
      const on = onCloud && team === target;
      const reach = reachOf(target, true);
      const s = status[c.id];
      return {
        label: c.name,
        leading: switching && on ? <Spinner size={14} className="shrink-0 text-muted" /> : <WithDot icon={<Icon icon={HardDrive} size={16} className="shrink-0 text-fg-2" />} reach={reach} />,
        current: on,
        onSelect: () => void switchComputer('cloud', target),
        hint: (
          <span className="flex items-center gap-2">
            {!on && waiting[target] ? <UnreadCount count={waiting[target]!} /> : null}
            {!on && s?.up && s.ms !== undefined ? <span className="text-note text-muted tabular-nums">{t('cloud.status.ms', { ms: s.ms })}</span> : null}
            {!on && reach === 'down' ? <span className="text-note text-danger">{t('cloud.status.down')}</span> : null}
            {check(on)}
          </span>
        ),
      };
    }),
  ];
  const adds: MenuItem[] = [
    ...(addOwn ? [{ label: cloudText('addComputer'), leading: <AddComputerIcon />, onSelect: addComputer }] : []),
    ...(selfSupported !== false ? [{ label: t('cloud.self.add'), leading: <AddComputerIcon />, onSelect: () => ui.openModal({ kind: 'self-hosted' }) }] : []),
  ];
  const items: (MenuItem | 'separator')[] = [...computers, ...(computers.length && adds.length ? ['separator' as const] : []), ...adds];
  const mark = busy ? <Spinner size={inSettings ? 15 : 13} className="shrink-0 text-muted" />
    : onSelf ? <Icon icon={HardDrive} size={16} className="shrink-0 text-fg-2" />
    : onCloud ? <CloudMark team={team ? (shown?.teamName ?? label) : undefined} size={16} warn={shown?.warn} />
      : <Icon icon={Laptop} size={16} className="shrink-0 text-fg-2" />;

  if (inSettings) {
    // this computer alone, and no cloud computer to add (or, only in the cloud, one cloud computer): nothing to switch between
    if (computers.length + adds.length < 2) return null;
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

  // the sidebar's: the computer's icon alone in a round button at its foot, beside Connect apps (its name is in the menu),
  // a blue dot always on its top-right edge so it reads as a switch (the owner, 2026-11-27: "so able to look switch")
  return (
    <Menu
      align={rail ? 'start' : 'end'}
      className="min-w-[248px] whitespace-nowrap"
      anchorClassName="flex shrink-0"
      items={items}
      trigger={(p) => (
        <button
          {...p}
          type="button"
          aria-label={t('cloud.menu.computer', { name: label })}
          title={label}
          className={cn(
            'ab-edge ab-press ab-pill squircle no-drag relative grid size-[35px] shrink-0 place-items-center rounded-control bg-surface-2 outline-none',
            'hover:bg-surface-3 focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]', p['aria-expanded'] && 'bg-surface-3',
          )}
        >
          {mark}
          {waitingElsewhere ? <UnreadCount count={waitingElsewhere} className="absolute -top-1.5 -end-1.5 z-10 ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]" /> : null}
          {/* on a remote computer the dot says how it is reached; on this one, blue, so the button reads as a switch */}
          {onCloud && team ? (
            <ReachDot reach={reachOf(team, onSelf) ?? 'unknown'} className="top-px end-px ring-[var(--ab-coat-solid,var(--ab-bg))]" />
          ) : (
            <span aria-hidden className="absolute top-px end-px size-2 rounded-full bg-unread ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]" />
          )}
        </button>
      )}
    />
  );
}
