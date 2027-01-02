import { useState } from 'react';
import { useT } from '../../lib/i18n';
import { IS_WEB } from '../../lib/platform';
import { cloudText, countBadge, onBrain, type ServerSignal } from '@appubot/chat-core';
import { Cloud, CreditCard, MonitorSmartphone, Pencil, Plus, Settings, Smartphone, Sun } from '../ui/icons';
import { Icon, Menu, Spinner, StatusDot, Tooltip, cn, type MenuItem } from '../ui';
import { ui, useStore } from '../../lib/store';
import { useHeldFor } from '../../lib/connectionQuiet';
import { startCloud, useCloud } from '../../features/cloud/cloudAccount';
import { ComputerIcon } from '../../features/cloud/ComputerMenu';
import { useListed } from '../../features/cloud/listed';
import { RenameComputerDialog, RenameDialog } from '../../features/cloud/CloudTeams';
import { useWeekOffer } from '../../features/bring/weekOffer';
import { addCloudComputer, addComputer, pickComputer, type ComputerEntry } from '../../features/cloud/computers';
import { asleepNow, filterTo, outOfReach, pickFilter, shownFilter, useComputerFilter } from '../../features/cloud/computerFilter';
import { useServerChecks } from '../../features/cloud/serverCheck';
import { screenComputerKey } from '../../features/cloud/cloudClient';
import { ADD_DEVICE, onceDevices } from '../../features/devices/deviceStore';
import { computerMenuRows } from './computerMenu';
import { RAISED, RAISED_ON, STRIP_BUTTON } from './Sidebar';

/** a mark on the button's bottom-right edge, ringed in the window's colour like an avatar's presence dot: a computer needs the person */
const DOT = 'ab-dot pointer-events-none absolute -end-px -bottom-px size-2.5 rounded-full bg-attention ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';

const SIGNAL_TONE: Record<ServerSignal, 'online' | 'warn' | 'idle'> = { online: 'online', slow: 'warn', offline: 'idle' };

/** a server's row end: its unread chats (a count in the unread blue, the size of a thread's count), then, out of reach or slow, its word, and its dot */
function ServerHint({ c, state }: { c: ComputerEntry; state: string | null }) {
  const t = useT();
  const count = countBadge(c.unread ?? 0);
  const word = c.server === 'paused' ? state : c.signal === 'slow' ? t('shared.server.slow') : c.signal === 'offline' ? t('shared.server.offline') : null;
  if (!count && !c.signal && !word) return null;
  return (
    <span className="ms-3 flex shrink-0 items-center gap-2">
      {count ? <span data-unread={c.unread} aria-label={`${count} ${t('sidebar.unread')}`} className="ab-pill grid h-4 min-w-4 place-items-center rounded-full bg-unread px-1 text-tiny leading-none font-medium text-white tabular-nums">{count}</span> : null}
      {c.signal || word ? (
        <span className="flex items-center gap-1.5 text-note text-muted">
          {word}
          {c.signal ? <StatusDot tone={SIGNAL_TONE[c.signal]} className="size-[7px]" title={c.signal === 'online' ? t('shared.server.online') : undefined} /> : null}
        </span>
      ) : null}
    </span>
  );
}

/** a row's end while its computer has a bot waiting: the button's own dot, after its state */
function NeedsHint({ state }: { state: string | null }) {
  const t = useT();
  return (
    <span className="ms-3 flex shrink-0 items-center gap-2 text-note text-muted">
      {state}
      <span role="img" aria-label={t('sidebar.needsYou')} title={t('sidebar.needsYou')} className="ab-dot size-[7px] rounded-full bg-attention" />
    </span>
  );
}

/** the Add row's icon: a plus in a tile's outline (the computer switcher's, before the rail) */
function AddComputerIcon() {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center rounded-[4px] text-muted shadow-[inset_0_0_0_1.25px_currentColor]">
      <Icon icon={Plus} size={10} strokeWidth={2.5} />
    </span>
  );
}

/**
 * The computers button's menu: All computers (with two or more), each computer with its icon, its state where it can't
 * answer now (Asleep, Offline, On hold) and a check on the one the list shows, its own things behind the ⋯ at its end
 * (Wake while asleep, Rename, Plan, Devices, Settings: on screen first for the last two), then Add a computer (its dialog, where more are
 * sold), or without a plan of their own Run bots in the cloud (`runInCloud`: the free week, else the plans), which on a
 * backend without that cloud is Add a cloud computer (Billing's plan cards).
 */
export function computerFilterItems({ computers, filter, view, addRefusedAt, canAdd, canAddMore, onRename, t, checking, onePlace = false, runInCloud }: {
  computers: readonly ComputerEntry[];
  filter: string | null;
  view: Parameters<typeof computerMenuRows>[1];
  addRefusedAt?: number | null;
  canAdd: boolean;
  canAddMore: boolean;
  onRename: (c: ComputerEntry) => void;
  t: ReturnType<typeof useT>;
  /** the server being checked before it comes on screen (serverCheck.ts): its icon spins */
  checking?: string | null;
  /** the web app: no All, the list shows the place on screen */
  onePlace?: boolean;
  /** the bots live in the cloud itself there, so what is offered is that and no computer */
  runInCloud?: (() => void) | undefined;
}): (MenuItem | 'separator')[] {
  const many = computers.length > 1;
  const pick = (c: ComputerEntry): void => { if (!onePlace) pickFilter(c); else if (!c.current) void pickComputer(c); };
  // a page is another place's until the switch is over: opened before, it would be the old place's or close with it
  const onceOn = (c: ComputerEntry, then: () => void): void => { if (c.current) then(); else void pickComputer(c).then(() => { if (screenComputerKey() === c.key) then(); }); };
  const row = (c: ComputerEntry): MenuItem => {
    const rows = computerMenuRows(c, view, addRefusedAt);
    const screen = (then: () => void) => () => { if (onePlace) { onceOn(c, then); return; } if (!c.current) filterTo(c); then(); };
    const state = outOfReach(c, view);
    const on = many ? (onePlace ? c.current : filter === c.key) : true;
    return {
      label: c.name,
      leading: <span className="grid size-4 shrink-0 place-items-center text-fg-2"><ComputerIcon c={c} size={16} busy={!!checking && c.key === `server:${checking}`} /></span>,
      ...(c.server ? { hint: <ServerHint c={c} state={state} /> } : c.needs ? { hint: <NeedsHint state={state} /> } : state ? { hint: <span className="shrink-0 text-note text-muted">{state}</span> } : {}),
      checked: on,
      current: on,
      disabled: c.pending,
      onSelect: () => (many ? pick(c) : undefined),
      moreLabel: t('sidebar.actions', { name: c.name }),
      more: [
        // an asleep cloud computer wakes from here, without going on screen (Rename, Plan and Settings don't need it awake)
        ...(asleepNow(c, view) ? [{ label: t('cloud.panel.wake'), icon: Sun, onSelect: () => void startCloud(c.team) }] : []),
        ...(rows.rename || rows.renameComputer ? [{ label: t('common.rename'), icon: Pencil, onSelect: () => onRename(c) }] : []),
        ...(rows.plan ? [{ label: t('cloud.teams.fact.plan'), icon: CreditCard, hint: rows.plan.name ? <span className="text-note text-muted">{rows.plan.name}</span> : undefined, onSelect: () => ui.openBilling(rows.plan!.target) }] : []),
        { label: t('settings.page.devices'), icon: Smartphone, onSelect: screen(() => (onePlace && !c.server && onBrain(view, c.team) ? onceDevices : (then: () => void) => then())(() => ui.openSettings('devices'))) },
        { label: t('common.settings'), icon: Settings, onSelect: screen(() => ui.openSettings(rows.settings ?? 'general')) },
      ],
    };
  };
  // the web app's: Settings › Devices' own Add a device, which is our cloud's
  const cloud = onePlace && canAddMore ? computers.find((c) => !c.server) : undefined;
  const addDevice = (): void => { if (cloud) onceOn(cloud, () => onceDevices(() => ui.openSettings('devices', ADD_DEVICE))); };
  const add: MenuItem[] = canAdd && !canAddMore && runInCloud ? [{ label: t('cloud.menu.runBots'), icon: Cloud, onSelect: runInCloud }] : canAdd || canAddMore ? [{ label: cloud ? t('devices.add') : cloudText(canAddMore ? 'addAComputer' : 'addComputer'), leading: <AddComputerIcon />, onSelect: cloud ? addDevice : canAddMore ? addComputer : addCloudComputer }] : [];
  return [
    ...(many && !onePlace ? [{ label: t('sidebar.allComputers'), icon: MonitorSmartphone, checked: !filter, current: !filter, onSelect: () => pickFilter(null) }, 'separator' as const] : []),
    ...computers.map(row),
    ...(add.length && computers.length ? ['separator' as const] : []),
    ...add,
  ];
}

/**
 * Which computers' bots the list shows, at the left of the sidebar's top strip's round buttons, dressed as they are
 * (search and +): the all-computers glyph while every computer's bots show (the default, kept while the app runs), else
 * the picked computer's icon (with one computer, its icon), a spinner while switching, the attention dot while a
 * computer off screen needs the person, one is on hold, or the one on screen has been out of reach a while. Its menu:
 * `computerFilterItems`. Picking a computer shows only its bots and puts it on screen; All shows every computer's. No
 * button where the web app shows no computers (`hidesComputers`). The web app has no All: its list shows one place at a
 * time (`listedComputers`), and the button names the one on screen and switches between them (`places`).
 */
export function ComputerFilter() {
  const t = useT();
  const { places: computers, plain, one, canAdd, canAddMore, switching } = useListed();
  const view = useCloud((s) => s.view);
  // one place at a time: the web app, and the desktop's one list beside a server
  const onePlace = IS_WEB || one;
  const filter = shownFilter(useComputerFilter((s) => s.key), computers);
  const addRefusedAt = useCloud((s) => s.addRefusedAt);
  const conn = useStore((s) => s.conn);
  const down = useHeldFor(conn !== 'connected') || conn === 'unauthorized' || conn === 'incompatible';
  const [renaming, setRenaming] = useState<ComputerEntry | null>(null);
  const checking = useServerChecks((s) => s.busy);
  const itself = useCloud((s) => !IS_WEB && !!s.view?.catalog?.freeCloud);
  const offer = useWeekOffer();
  // (in the web app an account with no computer yet: only the way to one)
  if (one ? computers.length < 2 : plain || (!computers.length && !canAdd && !canAddMore)) return null;
  const many = computers.length > 1;
  const picked = onePlace ? computers.find((c) => c.current) ?? computers[0] : many ? computers.find((c) => c.key === filter) : computers[0];
  const dot = computers.some((c) => !c.pending && (c.needs || c.warn)) || down;
  const label = checking ? t('shared.server.connecting') : picked ? (onePlace ? picked.name : t('cloud.menu.computer', { name: picked.name })) : many ? t('sidebar.allComputers') : cloudText('addComputer');
  const items = computerFilterItems({ computers, filter, view, addRefusedAt, canAdd, canAddMore, onRename: setRenaming, t, checking, onePlace, runInCloud: itself ? offer.open : undefined });
  const rows = renaming ? computerMenuRows(renaming, view, addRefusedAt) : null;
  return (
    <>
      <Menu
        align={onePlace ? 'start' : 'end'}
        className="min-w-[260px] whitespace-nowrap"
        anchorClassName="flex shrink-0"
        items={items}
        trigger={(p) => (
          <Tooltip label={label}>
            <button {...p} type="button" aria-label={label} data-computer-filter={picked?.key ?? 'all'} className={cn(STRIP_BUTTON, RAISED, p['aria-expanded'] && RAISED_ON)}>
              {switching ? <Spinner size={14} className="shrink-0 text-muted" />
                : picked ? <ComputerIcon c={{ ...picked, warn: false }} size={16} />
                  : <Icon icon={MonitorSmartphone} size={16} />}
              {dot ? <span aria-hidden data-dot="attention" className={DOT} /> : null}
            </button>
          </Tooltip>
        )}
      />
      {rows?.rename ? <RenameDialog t={rows.rename} open onClose={() => setRenaming(null)} /> : null}
      {rows?.renameComputer ? <RenameComputerDialog computer={rows.renameComputer} open onClose={() => setRenaming(null)} /> : null}
    </>
  );
}
