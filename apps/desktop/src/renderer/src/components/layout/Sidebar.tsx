import { useT } from '../../lib/i18n';
import { useEffect, useMemo, useState } from 'react';
import { type Bot, type Group, type Thread } from '@appubot/protocol';
import { GROUP_TILE_MAX, GROUP_TILE_TURN_S, buildRoster, groupTileLayout, rosterPreview } from '@appubot/chat-core';
import { AppsAdd, ChevronDown, ChevronRight, CircleArrowUp, FolderOpen, Headset, LogOut, Mail, MessageCircle, Pencil, Pin, Plus, Rss, Search, Settings, Smartphone, Trash2, User, UserPlus, Users } from '../ui/icons';
import { useTodayFeed } from '../../features/today/TodayView';
import { BotAvatar, Button, Icon, Menu, Spinner, Tooltip, cn, type BotPresence, type MenuItem } from '../ui';
import { call, deleteBot, openBot, openBotDetails, openThread, setPinned } from '../../lib/actions';
import { shortcut } from '../../lib/platform';
import { useHeldFor } from '../../lib/connectionQuiet';
import { SIDEBAR_WIDTH, getState, setState, threadFor, ui, useStore } from '../../lib/store';
import { useWorkMood } from '../../lib/workMood';
import { WhatsNewCard } from '../../features/whatsNew/WhatsNew';
import { CloudPromoCard } from '../../features/cloud/CloudPromoCard';
import { UpdateRow } from '../../features/update/UpdateRow';
import { ComputerMenu } from '../../features/cloud/ComputerMenu';
import { forgetCloud, useCloudLink } from '../../features/cloud/cloudClient';
import { paywallStart, signOutOfCloud, useCloud } from '../../features/cloud/cloudAccount';
import { emailSupport, openSupport } from '../../features/support/support';
import { BILLING_PLANS_TITLE, settingAnchorId, teamInviteTarget } from '../../features/settings/nav';
import { accountPlan } from './accountMenu';
import { PersonAvatar } from '../../features/cloud/CloudTeams';
import { ResizeHandle } from './ResizeHandle';
import { BotThreads, StatusMark } from './ThreadList';
import { closedBots, setBotOpen, shownFromRow, threadShown } from './openBots';
import { AnimatePresence } from 'motion/react';
import { deleteGroup, updateGroup } from '../../features/groups/groups';

/**
 * The roster's type and fills, one set for bots and groups (2026-11-27). A row is 58px from
 * one to the next with no fill at rest; its two lines are as tall as its picture (18 + 1 + 17 = 36), so the name starts
 * level with the avatar's top; the second line sits a step back from the name, so the list reads by its names. The
 * hover and the chosen row's wash are rounded rectangles (two-line rows are never pills). No row says when it was last
 * active (the owner's call, 2026-11-11).
 */
const AVATAR = 36;
/** a pinned bot's picture on its tile: three tiles across the default sidebar, each about 95×92 */
const PINNED_AVATAR = 56;
/** a pinned tile: no fill at rest, the avatar and name on the sidebar itself; under the pointer and when open, a row's wash */
const TILE = 'squircle relative min-w-0 rounded-[12px]';
const TILE_BUTTON = 'ab-press squircle no-drag relative flex h-[92px] w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-[12px] px-1 outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]';
const TILE_NAME = 'min-w-0 truncate text-[13px] leading-[17px] font-medium text-fg';
/** a tile's unread dot: the size and place of its avatar's presence dot (BotAvatar), in the unread blue */
const TILE_UNREAD = 'absolute -end-px -bottom-px size-[13px] rounded-full bg-unread ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
const ROW_HOVER = 'hover:bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
const ROW_BUTTON = 'ab-press squircle no-drag relative flex min-w-0 flex-1 items-center gap-2.5 rounded-row px-2 py-[11px] text-start outline-none focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]';
const ROW_NAME = 'min-w-0 truncate text-lead leading-[18px] font-semibold tracking-ui text-fg';
const ROW_PREVIEW = 'truncate text-ui leading-[17px]';
const PREVIEW_INK = 'text-[color-mix(in_srgb,var(--ab-fg)_66%,transparent)]';
/** the sidebar's round buttons, one size: search and + in the top strip, Connect apps at the bottom */
/**
 * the chevron right after a bot's name, the only thing that shows or hides its threads: a round 28px button over the
 * room the name line keeps for it, so a long name truncates before it. Hidden until the row is under the pointer or
 * holds keyboard focus; it fades, so the name never moves.
 */
const CHEVRON = 'ab-press ab-pill squircle no-drag absolute opacity-0 [transition:opacity_200ms_var(--ease-t3),transform_150ms_var(--ease-t3)] group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 [position-anchor:--bot-chevron] [top:calc(anchor(top)-5px)] [left:anchor(left)] grid size-7 place-items-center rounded-control text-muted outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] hover:text-fg active:bg-[color-mix(in_srgb,var(--ab-fg)_11%,transparent)] focus-visible:shadow-[inset_0_0_0_2px_var(--ab-ring)]';
const STRIP_BUTTON = 'ab-press ab-pill squircle no-drag relative grid size-[35px] shrink-0 place-items-center rounded-control text-fg-2 hover:text-fg focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]';

/** the attention dot on a strip button's corner, ringed in the sidebar's colour like an avatar's */
const STRIP_DOT = 'absolute -end-px -top-px size-2.5 rounded-full bg-attention ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';

/** The chosen row's wash, in place (nothing slides between rows). */
function RowWash() {
  return <span aria-hidden className={cn('squircle pointer-events-none absolute inset-0 rounded-row', ROW_ON)} />;
}

/**
 * A group's picture. In the sidebar its members sit on the corners of a shape that slowly turns, each bot upright
 * (Reduce motion holds it still); an empty group shows the people icon. The room's header (`bare`, a breadcrumb's
 * size, too small for a shape) lays every member in a row, each next one over the one before.
 */
export function GroupTile({ members, size = AVATAR, bare = false }: { members: Bot[]; size?: number; bare?: boolean }) {
  if (!members.length) return <span className="grid shrink-0 place-items-center text-muted" style={{ width: size, height: size }}><Icon icon={Users} size={Math.round(size * 0.5)} /></span>;
  if (!bare) {
    const shown = members.slice(0, GROUP_TILE_MAX);
    const { avatar, points } = groupTileLayout(shown.length, size);
    const spin = shown.length > 1;
    const turn = `${GROUP_TILE_TURN_S}s linear infinite`;
    return (
      <span aria-hidden className={cn('relative block shrink-0', spin && 'motion-reduce:!animate-none')} style={{ width: size, height: size, ...(spin ? { animation: `ab-orbit ${turn}` } : {}) }}>
        {shown.map((b, k) => (
          <span key={b.id} className="absolute grid place-items-center" style={{ left: points[k]!.x - avatar / 2, top: points[k]!.y - avatar / 2, width: avatar, height: avatar }}>
            <span className={cn('grid place-items-center', spin && 'motion-reduce:!animate-none')} style={spin ? { animation: `ab-orbit-upright ${turn}` } : undefined}>
              <BotAvatar bot={b} size={avatar} still />
            </span>
          </span>
        ))}
      </span>
    );
  }
  // the room's header: every member in a row, each next one laid over the one before it
  const shown = members.slice(0, GROUP_TILE_MAX);
  return (
    <span aria-hidden className="flex shrink-0 items-center">
      {shown.map((b, k) => (
        <span key={b.id} className="grid shrink-0 place-items-center" style={{ marginLeft: k ? -Math.round(size * 0.38) : 0, zIndex: k + 1 }}>
          <BotAvatar bot={b} size={size} still />
        </span>
      ))}
    </span>
  );
}

/** A group of bots in the roster: its members on a turning shape, its name, the room's last line, who is working. */
function GroupRow({ group, selected }: { group: Group; selected: boolean }) {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const members = group.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const working = group.working.map((id) => bots.find((b) => b.id === id)?.name).filter(Boolean) as string[];
  return (
    <div
      onContextMenu={(e) => { e.preventDefault(); e.currentTarget.querySelector<HTMLButtonElement>('[data-group-actions]')?.click(); }}
      className={cn('group/row squircle relative flex w-full items-center rounded-row', !selected && ROW_HOVER)}
    >
      {selected ? <RowWash /> : null}
      <button type="button" aria-current={selected || undefined} onClick={() => ui.selectGroup(group.id)} className={ROW_BUTTON}>
        <span className="relative grid size-9 shrink-0 place-items-center">
          <GroupTile members={members} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex min-w-0 items-center gap-2">
            <span dir="auto" className={ROW_NAME}>{group.name}</span>
          </span>
          <span dir="auto" className={cn(ROW_PREVIEW, PREVIEW_INK)}>
            {working.length ? t('nav.group.working', { names: working.join(', ') }) : group.lastMessagePreview || members.map((b) => b.name).join(', ') || t('sidebar.noBots')}
          </span>
        </span>
      </button>
      <GroupRowMenu group={group} />
    </div>
  );
}

/** A group's actions, from a right-click on its row or tile (the button only shows for keyboard focus). */
function GroupRowMenu({ group, className }: { group: Group; className?: string }) {
  const t = useT();
  // a computer from before groups could be pinned: no Pin there (it would never stick)
  const pins = useStore((s) => !!s.system?.groupPins);
  return (
    <span className={cn('pointer-events-none absolute opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100', className ?? 'top-1/2 end-1.5 -translate-y-1/2')}>
      <Menu
        trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={ChevronRight} aria-label={t('nav.group.actions', { name: group.name })} data-group-actions className="bg-[var(--ab-popover)] shadow-[0_1px_3px_rgba(0,0,0,.12)]" />}
        items={[
          ...(pins ? [{ label: group.pinned ? t('sidebar.unpin') : t('sidebar.pin'), icon: Pin, onSelect: () => void updateGroup(group.id, { pinned: !group.pinned }) }, 'separator' as const] : []),
          { label: t('nav.group.edit'), icon: Pencil, onSelect: () => ui.openModal({ kind: 'group', groupId: group.id }) },
          'separator',
          { label: t('nav.group.delete'), icon: Trash2, danger: true, onSelect: () => deleteGroup(group) },
        ]}
      />
    </span>
  );
}

/**
 * A pinned group at the top of the roster, beside the pinned bots: its members' tile large, its name under it; the
 * open one filled like a selected row. Right-click for its actions (Unpin…).
 */
function GroupPinTile({ group, selected }: { group: Group; selected: boolean }) {
  const bots = useStore((s) => s.bots);
  const members = group.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  return (
    <div
      onContextMenu={(e) => { e.preventDefault(); e.currentTarget.querySelector<HTMLButtonElement>('[data-group-actions]')?.click(); }}
      className={cn('group/tile', TILE, selected ? ROW_ON : ROW_HOVER)}
    >
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={() => ui.selectGroup(group.id)}
        className={TILE_BUTTON}
      >
        <span className="grid place-items-center" style={{ width: PINNED_AVATAR, height: PINNED_AVATAR }}><GroupTile members={members} size={PINNED_AVATAR} /></span>
        <span className={cn(TILE_NAME, 'max-w-full')}>{group.name}</span>
      </button>
      <GroupRowMenu group={group} className="top-1.5 end-1.5" />
    </div>
  );
}

/**
 * A bot: its latest message (from whichever of its threads), an unread dot for any of them, its presence. Clicking it
 * opens its main thread (its current one, where Telegram and turns that name no thread go); the chevron shows or
 * hides its threads under it. While they show, the open thread's row carries the wash instead of the bot's and each
 * thread its own status; closed, the end of its name line shows the strongest of them (waiting on you, working, unread).
 */
function BotRow({ bot, latest, main, selected, unread, presence, expanded, onToggle, onOpen }: {
  bot: Bot; latest: Thread | undefined; main: Thread | undefined; selected: boolean; unread: boolean; presence: BotPresence;
  /** its threads are listed under it (undefined: it has none to list, so no chevron) */
  expanded: boolean | undefined; onToggle: () => void;
  /** the row is about to open `threadId` (its list stays as it is) */
  onOpen: (threadId: string | null) => void;
}) {
  const t = useT();
  const work = useWorkMood(presence === 'working' ? bot.id : undefined);
  return (
    <div
      // right-click opens the bot's actions (the menu button only shows for keyboard focus)
      onContextMenu={(e) => { e.preventDefault(); e.currentTarget.querySelector<HTMLButtonElement>('[data-bot-actions]')?.click(); }}
      className={cn(
        'group/row squircle relative flex w-full items-center rounded-row [anchor-scope:--bot-chevron]',
        !selected && ROW_HOVER,
      )}
    >
      {selected && !expanded ? <RowWash /> : null}
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={() => {
          onOpen(main?.id ?? threadFor(getState(), bot.id));
          if (main) void openThread(main.id);
          else openBot(bot.id);
        }}
        className={ROW_BUTTON}
      >
        <BotAvatar bot={bot} size={AVATAR} presence={presence} badge compact mood={presence === 'working' ? work ?? 'working' : undefined} />
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex min-w-0 items-center gap-px">
              <span dir="auto" className={ROW_NAME}>{bot.name}</span>
              {expanded === undefined ? null : <span aria-hidden className="h-[18px] w-7 shrink-0 [anchor-name:--bot-chevron]" />}
            </span>
            <span className="min-w-1 flex-1" />
            {expanded ? null : <StatusMark mark={presence === 'needs-you' ? 'waiting' : presence === 'working' ? 'working' : unread ? 'unread' : null} />}
          </span>
          <span dir="auto" className={cn(ROW_PREVIEW, unread ? 'text-fg-2' : PREVIEW_INK)}>
            {rosterPreview(bot, latest, presence)}
          </span>
        </span>
      </button>
      {expanded === undefined ? null : (
        <button type="button" aria-label={t('nav.botThreads', { name: bot.name })} aria-expanded={expanded} onClick={onToggle} className={CHEVRON}>
          <Icon icon={ChevronDown} size={14} className={cn('transition-transform duration-200 motion-reduce:transition-none', !expanded && '-rotate-90 rtl:rotate-90')} />
        </button>
      )}
      <BotRowMenu bot={bot} />
    </div>
  );
}

/** A bot's actions, from a right-click on its row or tile (the button only shows for keyboard focus). */
function BotRowMenu({ bot, className }: { bot: Bot; className?: string }) {
  // a remote computer's workspace folder can't open in this Mac's Finder
  const remote = useCloudLink((s) => s.computer === 'cloud');
  const groups = useStore((s) => s.groupsSupported);
  const t = useT();
  return (
    <span className={cn('pointer-events-none absolute opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100', className ?? 'top-1/2 end-1.5 -translate-y-1/2')}>
      <Menu
        trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={ChevronRight} aria-label={t('sidebar.actions', { name: bot.name })} data-bot-actions className="bg-[var(--ab-popover)] shadow-[0_1px_3px_rgba(0,0,0,.12)]" />}
        items={[
          { label: bot.pinned ? t('sidebar.unpin') : t('sidebar.pin'), icon: Pin, onSelect: () => setPinned(bot, !bot.pinned) },
          'separator',
          { label: t('sidebar.botSettings'), icon: Settings, onSelect: () => openBotDetails(bot.id) },
          // a group starts here (the + makes bots only): this bot in it, the others picked in the editor
          ...(groups ? [{ label: t('sidebar.makeGroup'), icon: Users, onSelect: () => ui.openModal({ kind: 'group', withBotId: bot.id }) }] : []),
          ...(remote ? [] : [{ label: t('sidebar.openWorkspace'), icon: FolderOpen, onSelect: () => void call('system.openPath', { path: bot.workspace }) }]),
          'separator',
          {
            label: t('sidebar.deleteBot'), icon: Trash2, danger: true,
            onSelect: () => deleteBot(bot, { body: t('sidebar.deleteBot.body'), confirmLabel: t('common.delete') }),
          },
        ]}
      />
    </span>
  );
}

/**
 * A pinned bot at the top of the roster: its avatar large with its presence, its name under it; the open one filled
 * like a selected row. A reply you haven't seen puts a blue dot where the presence dot sits, at the avatar's
 * bottom-right, while the bot isn't working or waiting on you. Right-click for its actions (Unpin…).
 */
function BotTile({ bot, selected, unread, presence }: { bot: Bot; selected: boolean; unread: boolean; presence: BotPresence }) {
  const t = useT();
  const work = useWorkMood(presence === 'working' ? bot.id : undefined);
  return (
    <div
      onContextMenu={(e) => { e.preventDefault(); e.currentTarget.querySelector<HTMLButtonElement>('[data-bot-actions]')?.click(); }}
      className={cn('group/tile', TILE, selected ? ROW_ON : ROW_HOVER)}
    >
      <button
        type="button"
        aria-current={selected || undefined}
        onClick={() => openBot(bot.id)}
        className={TILE_BUTTON}
      >
        <span className="relative">
          <BotAvatar bot={bot} size={PINNED_AVATAR} presence={presence} badge compact mood={presence === 'working' ? work ?? 'working' : undefined} />
          {unread && !presence ? (
            <span role="img" aria-label={t('sidebar.unread')} className={TILE_UNREAD} />
          ) : null}
        </span>
        <span className="flex max-w-full min-w-0 items-center">
          <span className={TILE_NAME}>{bot.name}</span>
        </span>
      </button>
      <BotRowMenu bot={bot} className="top-1.5 end-1.5" />
    </div>
  );
}

/**
 * The sidebar's round buttons (search, +, Connect apps) are the app's secondary button (components/ui/Button.tsx): an
 * ink fill with a hairline edge (index.css `.ab-edge`), a light step deeper under the pointer, and a dark one
 * while pressed or while what they open is open.
 */
const RAISED = 'ab-edge bg-surface-2 hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
const RAISED_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';

/** Opens the Connect apps popup: a round button at the foot's right, its name in its tooltip. */
function ConnectApps() {
  const t = useT();
  const open = useStore((s) => s.appsOpen);
  return (
    <Tooltip label={t('nav.connectApps')} side="top">
      <button type="button" aria-label={t('nav.connectApps')} aria-haspopup="dialog" onClick={() => ui.openApps()} className={cn(STRIP_BUTTON, RAISED, open && RAISED_ON)}>
        <Icon icon={AppsAdd} size={16} />
      </button>
    </Tooltip>
  );
}

/**
 * Who is using AppuBot, at the foot's left: their picture (or initials) and name, signed in; else a person on the same
 * round fill, and the word Settings. Only a lost connection puts a dot on it. It opens the account menu, in three groups: the plan (Upgrade plan,
 * not on the top plan; Invite teammates, on a Work plan you run; how much is used lives in Settings › Usage, not here:
 * the owner's call, 2026-11-28), then AppuBot on your phone (a code to scan and the stores' badges), Support (a chat
 * with us or an email) and Settings, then Log out. The row has no fill of its own, under the pointer, pressed or open (the owner's call, 2026-11-27: "rm
 * this hover bro on name"). The name is grey at rest and turns white under the pointer and while the menu is open.
 * The picture is the round buttons' size with their edge, centred on their line, so the foot reads as one row of circles.
 */
function AccountButton({ down }: { down: boolean }) {
  const t = useT();
  const view = useCloud((s) => s.view);
  const supported = useCloud((s) => s.supported !== false);
  const email = view?.signedIn ? view.account?.email : undefined;
  const name = view?.signedIn ? (view.account?.name ?? email) : undefined;
  const plan = accountPlan(view);
  const upgrade = () => {
    paywallStart.kind = plan.upgrade ?? 'personal';
    ui.openSettings('billing', plan.name === t('nav.account.free') ? settingAnchorId(BILLING_PLANS_TITLE) : undefined);
  };
  const planRows: MenuItem[] = !supported ? [] : [
    ...(plan.upgrade ? [{ label: t('nav.account.upgrade'), icon: CircleArrowUp, onSelect: upgrade }] : []),
    ...(plan.inviteTeam ? [{ label: t('nav.account.invite'), icon: UserPlus, onSelect: () => ui.openSettings('team', teamInviteTarget(plan.inviteTeam!)) }] : []),
  ];
  const items: (MenuItem | 'separator')[] = [
    ...planRows,
    ...(planRows.length ? ['separator' as const] : []),
    { label: t('nav.account.mobile'), icon: Smartphone, onSelect: () => ui.openModal({ kind: 'phone-app' }) },
    { label: t('nav.account.support'), icon: Headset, onSelect: () => {}, items: [
      { label: t('nav.account.chat'), icon: MessageCircle, onSelect: openSupport },
      { label: t('nav.account.email'), icon: Mail, onSelect: emailSupport },
    ] },
    { label: t('common.settings'), icon: Settings, hint: <span className="text-note text-muted">{shortcut(',')}</span>, onSelect: () => ui.openSettings() },
    ...(view?.signedIn ? ['separator' as const, { label: t('nav.account.logOut'), icon: LogOut, onSelect: () => { forgetCloud(); void signOutOfCloud(); } }] : []),
  ];
  return (
    <Menu
      align="start"
      anchorClassName="min-w-0 flex-1"
      className="mb-1 min-w-[228px]"
      items={items}
      trigger={(p) => (
        <Tooltip label={down ? t('common.reconnecting') : null} side="top">
          <button
            {...p}
            type="button"
            aria-label={name ? `${name}, ${t('common.settings')}` : t('common.settings')}
            className="group/account ab-press ab-pill squircle no-drag flex h-[35px] w-full min-w-0 items-center gap-2.5 rounded-row text-start text-muted outline-none hover:text-fg aria-expanded:text-fg focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
          >
            <span className="relative grid size-[35px] shrink-0 place-items-center">
              {email ? <PersonAvatar email={email} name={view?.account?.name} size={35} photoUrl={view?.account?.photoUrl} />
                : <span className="grid size-[35px] place-items-center rounded-full bg-surface-2 text-fg-2 group-hover/account:bg-surface-3 group-hover/account:text-fg group-aria-expanded/account:bg-surface-3"><Icon icon={User} size={16} /></span>}
              <span aria-hidden className="ab-edge pointer-events-none absolute inset-0 rounded-full" />
              {down ? <span className="absolute end-0 bottom-0 size-2.5 rounded-full bg-attention ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]" /> : null}
            </span>
            <span className="min-w-0 truncate text-copy font-medium">{name ?? t('common.settings')}</span>
          </button>
        </Tooltip>
      )}
    />
  );
}

/**
 * Today in the top strip, beside search: a round button like its neighbours with the feed's icon, darker while the page
 * is open, with the roster's attention dot while a chat needs you (features/today).
 */
function TodayButton({ on }: { on: boolean }) {
  const t = useT();
  const needs = useTodayFeed().some((x) => x.feed === 'needs');
  return (
    <Tooltip label={t('today.title')}>
      <button type="button" aria-label={t('today.title')} aria-pressed={on} onClick={() => ui.openPage('today')} className={cn(STRIP_BUTTON, RAISED, on && cn(RAISED_ON, 'text-fg'))}>
        <Icon icon={Rss} size={16} />
        {needs ? <span role="img" aria-label={t('sidebar.needsYou')} className={STRIP_DOT} /> : null}
      </button>
    </Tooltip>
  );
}

export function Sidebar() {
  const t = useT();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const selectedBotId = useStore((s) => s.selectedBotId);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pendingPermissions);
  const width = useStore((s) => s.sidebarWidth);
  // the cloud computer on screen, its bots not here yet (waking): the roster waits rather than saying "No bots yet"
  const cloudLoading = useCloudLink((s) => s.computer === 'cloud' && !s.ready);
  const conn = useStore((s) => s.conn);
  // opening the app, a switch or a cloud computer waking say nothing (lib/connectionQuiet.ts): the account's dot shows
  // only once the connection has been down a while, or at once for a refusal that waiting can't fix
  const down = useHeldFor(conn !== 'connected') || conn === 'unauthorized' || conn === 'incompatible';
  /** bots whose threads are listed under them: none when the app opens */
  const [openBots, setOpenBots] = useState(closedBots);
  const expanded = openBots.open;
  const setOpen = (id: string, open: boolean) => setOpenBots((s) => setBotOpen(s, id, open));
  // opening a thread opens its bot's list, so the thread shows where it sits; the one the app opens on doesn't
  const hydrated = useStore((s) => s.hydrated);
  const onScreenThreadId = useStore((s) => (s.selectedGroupId === null ? s.selectedThreadId : null));
  const onScreenBotId = threads.find((x) => x.id === onScreenThreadId)?.botId;
  useEffect(() => { if (hydrated) setOpenBots((s) => threadShown(s, onScreenThreadId, onScreenBotId)); }, [hydrated, onScreenThreadId, onScreenBotId]);
  /** bots with threads to list: the others get no chevron */
  const withThreads = useMemo(() => new Set(threads.filter((x) => x.source !== 'group').map((x) => x.botId)), [threads]);

  const rows = useMemo(
    () => buildRoster(bots, threads, { unread, waiting: new Set(pending.map((p) => p.threadId)) }),
    [bots, threads, unread, pending],
  );
  // pinned bots sit on top as tiles, in the order they were made
  const pinned = bots.flatMap((b) => (b.pinned ? rows.filter((r) => r.bot.id === b.id) : []));
  const listed = rows.filter((r) => !r.bot.pinned);
  // groups of bots, newest activity first
  const allGroups = useStore((s) => s.groups);
  const groupsSupported = useStore((s) => s.groupsSupported);
  const selectedGroupId = useStore((s) => (s.mainPage ? '' : s.selectedGroupId));
  const mainPage = useStore((s) => s.mainPage);
  const sortedGroups = useMemo(() => (groupsSupported ? [...allGroups] : []).sort((a, b) => (b.lastActiveAt ?? b.createdAt) - (a.lastActiveAt ?? a.createdAt)), [allGroups, groupsSupported]);
  // pinned groups sit on top as tiles, after the pinned bots; the rest in the list
  const pinnedGroups = useMemo(() => (groupsSupported ? allGroups.filter((g) => g.pinned) : []), [allGroups, groupsSupported]);
  const groups = useMemo(() => sortedGroups.filter((g) => !g.pinned), [sortedGroups]);

  return (
    <aside className="relative flex h-full shrink-0 flex-col" style={{ width }}>
      <>
        {/* top strip: traffic lights at its left, and at its right two round buttons, 11px apart: search (it opens the ⌘K
            palette: bots, groups, chats, actions, settings; the roster has no field) and +, which makes a bot (a group
            starts from a bot's menu). The computer picker sits at the foot. The room between drags the window. */}
        <div className="drag flex h-16 shrink-0 items-center justify-end gap-[11px] pe-2.5 pl-[84px]">
          <TodayButton on={mainPage === 'today'} />
          <Tooltip label={`${t('common.search')} ${shortcut('K')}`}>
            <button type="button" aria-label={t('common.search')} onClick={() => ui.openModal({ kind: 'quick' })} className={cn(STRIP_BUTTON, RAISED)}>
              <Icon icon={Search} size={15} />
            </button>
          </Tooltip>
          {/* + makes a bot, nothing else (the owner's call, 2026-11-18): a group starts from a bot's menu, Make a group */}
          <Tooltip label={t('sidebar.newBot')}>
            <button type="button" aria-label={t('sidebar.newBot')} onClick={() => ui.openModal({ kind: 'new-bot' })} className={cn(STRIP_BUTTON, RAISED)}>
              <Icon icon={Plus} size={16} />
            </button>
          </Tooltip>
        </div>

        {/* one rail, no headings: the pinned bots as tiles, every other bot, then the groups */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-2" aria-label={t('sidebar.bots')}>
          {pinned.length || pinnedGroups.length ? (
            <ul className="mb-2 grid grid-cols-3 gap-1" aria-label={t('sidebar.pinned')}>
              {pinned.map((r) => (
                <li key={r.bot.id} className="min-w-0">
                  <BotTile bot={r.bot} selected={selectedGroupId === null && r.bot.id === selectedBotId} unread={r.unread} presence={r.presence} />
                </li>
              ))}
              {pinnedGroups.map((g) => (
                <li key={g.id} className="min-w-0"><GroupPinTile group={g} selected={g.id === selectedGroupId} /></li>
              ))}
            </ul>
          ) : null}
          <ul className="flex flex-col gap-px">
            {listed.map((r) => (
              <li key={r.bot.id}>
                <BotRow
                  bot={r.bot} latest={r.latest} main={r.chat} selected={selectedGroupId === null && r.bot.id === selectedBotId} unread={r.unread} presence={r.presence}
                  expanded={withThreads.has(r.bot.id) ? expanded.has(r.bot.id) : undefined} onToggle={() => setOpen(r.bot.id, !expanded.has(r.bot.id))}
                  onOpen={(id) => setOpenBots((s) => shownFromRow(s, id))}
                />
                <AnimatePresence initial={false}>{expanded.has(r.bot.id) && withThreads.has(r.bot.id) ? <BotThreads key="threads" bot={r.bot} /> : null}</AnimatePresence>
              </li>
            ))}
            {groups.map((g) => <li key={g.id}><GroupRow group={g} selected={g.id === selectedGroupId} /></li>)}
          </ul>
          {!rows.length && !groups.length && !pinnedGroups.length ? (
            cloudLoading ? <div className="flex justify-center px-3 py-8"><Spinner size={14} className="text-muted" /></div>
              : <div className="px-3 py-8 text-center text-ui text-muted">{t('sidebar.noBots')}</div>
          ) : null}
        </nav>

        <WhatsNewCard />
        <CloudPromoCard />
        <UpdateRow />
        {/* the foot: who you are (Settings and Account in its menu) at the left; the computer picker and Connect apps at the right */}
        <div className="flex shrink-0 items-center gap-2 px-2 pt-1 pb-2">
          <AccountButton down={down} />
          <ComputerMenu />
          <ConnectApps />
        </div>
      </>

      <ResizeHandle side="right" label={t('sidebar.resize')} width={width} min={240} max={380} onWidth={(w) => setState({ sidebarWidth: w })} onReset={() => setState({ sidebarWidth: SIDEBAR_WIDTH })} />
    </aside>
  );
}
