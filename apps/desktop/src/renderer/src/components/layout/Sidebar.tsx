import { useT } from '../../lib/i18n';
import { openFind } from '../../features/chat/ThreadSearch';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react';
import { DUPLICATE_FEATURE, type Bot, type Group, type Thread } from '@appubot/protocol';
import { GROUP_TILE_MAX, GROUP_TILE_TURN_S, allBots, folderOrder, groupTileLayout, inFolders, moveFolder, rosterPreview, sameFolder, type BotListing, type ComputerLists, type GroupListing } from '@appubot/chat-core';
import { ChevronDown, ChevronRight, Folder, FolderMinus, Pencil, Plus, Search, SidebarLeft, Users } from '../ui/icons';
import { BotAvatar, Button, Icon, Menu, SaidHere, Spinner, TitleTag, Tooltip, cn, contextMenu, useSpot, type BotPresence, type MenuItems } from '../ui';
import { fadeStyle, useScrollEdges } from '../ui/scrollEdges';
import { botMenuItems, groupMenuItems, newMenuItems, type FolderMove } from './rowMenus';
import { exportBot } from '../../features/bots/botFileActions';
import { call, deleteBot, duplicateBot, openBot, openBotDetails, openThread, setPinned } from '../../lib/actions';
import { localGateway, serverHas } from '../../lib/gateway';
import { IS_WEB, shortcut } from '../../lib/platform';
import { TAB_ROW } from '../../lib/tabRow';
import { useOffscreenPause } from '../../lib/away';
import { commandLabel } from '../../lib/keys';
import { SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_WIDTH, chatThreadFor, getState, groupThreadOf, groupWaits, pushToast, setListWidth, threadFor, ui, useStore } from '../../lib/store';
import { pushDone } from '../../lib/done';
import { useWorkKind, useWorkMood } from '../../lib/workMood';
import { WhatsNewCard } from '../../features/whatsNew/WhatsNew';
import { CloudPromoCard } from '../../features/cloud/CloudPromoCard';
import { UpdateRow } from '../../features/update/UpdateRow';
import gmailLogo from '../../assets/app-logos/gmail.svg';
import slackLogo from '../../assets/app-logos/slack.svg';
import notionLogo from '../../assets/app-logos/notion.svg';
import githubLogo from '../../assets/app-logos/github.svg';
import { ResizeHandle } from './ResizeHandle';
import { ComputerFilter } from './ComputerFilter';
import { ComputerIcon, useComputers } from '../../features/cloud/ComputerMenu';
import { hidesComputers, listedComputers, type ComputerEntry } from '../../features/cloud/computers';
import { useAwayMood, useRosters } from '../../features/cloud/rosters';
import { actOn, pinAway } from '../../features/cloud/awayActions';
import { loadRosters, useCloudLink } from '../../features/cloud/cloudClient';
import { watchAll } from '../../features/cloud/watchList';
import { asleepNow, newBotOn, outOfReach, rowOutOfReach, shownFilter, useComputerFilter } from '../../features/cloud/computerFilter';
import { openOnComputer } from '../../features/cloud/openOn';
import { useCloud } from '../../features/cloud/cloudAccount';
import { usePausedCloud } from '../../features/cloud/CloudPane';
import { moveTargets, openMoveBot, type ComputerKey } from '../../features/bots/MoveBotDialog';
import { isLocalId } from '../../lib/outbox';
import { useRailTab } from './railTabs';
import { BotThreads, LimitChip, StatusMark, heldLine, sidebarRows, type AwayThreads } from './ThreadList';
import { NeedsYouChip, needOf, waitingAsk } from './needsYou';
import { closedBots, setBotOpen, shownFromRow, threadShown } from './openBots';
import { AnimatePresence } from 'motion/react';
import { deleteGroup, updateGroup } from '../../features/groups/groups';
import { moveBot, sendWaiting, useWaitingOrders, withWaiting } from '../../features/cloud/botOrder';
import { slideOf, useRowDrag } from './rowDrag';
import { inFolder, loadFolded, moveToFolder, newFolder, orderFolders, removeFolder, renameFolder, saveFolded, type FiledRow } from '../../features/folders/folders';
import { FOLDED_WIDTH, setSidebarFolded, useSidebarFold } from './sidebarFold';
import { openMarketApps } from '../../features/marketplace/marketplaceStore';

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
const TILE = 'squircle relative h-full min-w-0 rounded-[12px]';
const TILE_BUTTON = 'ab-press squircle no-drag relative flex h-full min-h-[92px] w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-[12px] px-1 py-1.5 outline-none';
const TILE_NAME = 'min-w-0 truncate text-ui leading-[17px] font-medium text-fg';
/** the computer's icon after a tile's name, and after a row's: the name's size */
const TILE_MARK = 13;
const ROW_MARK = 15;
/** a tile's unread dot: the size and place of its avatar's presence dot (BotAvatar), in the unread blue */
const TILE_UNREAD = 'ab-dot absolute -end-px -bottom-px size-[13px] rounded-full bg-unread ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';
const ROW_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_4%,transparent)]';
/** under the pointer or holding keyboard focus: a lighter wash than the chosen row's, faded in over 120ms */
const ROW_HOVER = 'transition-[background-color] duration-[120ms] ease-[var(--ease-t3)] motion-reduce:transition-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)] ab-within data-focus-visible:bg-[color-mix(in_srgb,var(--ab-fg)_6%,transparent)]';
const ROW_BUTTON = 'ab-press squircle no-drag relative flex min-w-0 flex-1 items-center gap-2.5 rounded-row px-2 py-[11px] text-start outline-none';
const ROW_NAME = 'min-w-0 truncate text-lead leading-[18px] font-semibold tracking-ui text-fg';
const ROW_PREVIEW = 'truncate text-ui leading-[17px]';
const PREVIEW_INK = 'text-[color-mix(in_srgb,var(--ab-fg)_66%,transparent)]';
/**
 * the chevron right after a bot's name, the only thing that shows or hides its threads: a round 28px button over the
 * room the name line keeps for it, so a long name truncates before it. Hidden until the row is under the pointer or
 * holds keyboard focus; it fades, so the name never moves. No fill behind it: hovered it only darkens, and keyboard
 * focus draws a ring.
 */
const CHEVRON = 'bot-chevron ab-press ab-pill squircle no-drag absolute opacity-0 [transition:opacity_200ms_var(--ease-t3),transform_150ms_var(--ease-t3)] group-hover/row:opacity-100 group-data-focus-visible/row:opacity-100 [position-anchor:--bot-chevron] [top:calc(anchor(top)-5px)] [left:anchor(left)] grid size-control-sm place-items-center rounded-control text-muted outline-none hover:text-fg';
export const STRIP_BUTTON = 'ab-press ab-pill squircle no-drag relative grid size-control-lg shrink-0 place-items-center rounded-control text-fg-2 hover:text-fg focus-visible:outline-none';

/** a row being dragged: lifted off the list, solid in the chosen row's tone, following the pointer; held, it doesn't shrink */
const LIFTED = 'squircle relative z-10 cursor-grabbing rounded-row bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,var(--ab-coat-solid,var(--ab-bg)))] shadow-[0_8px_24px_rgba(0,0,0,.14),0_1px_3px_rgba(0,0,0,.08),inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_6%,transparent)] dark:bg-[color-mix(in_srgb,var(--ab-fg)_11%,var(--ab-coat-solid,var(--ab-bg)))] dark:shadow-[0_10px_28px_rgba(0,0,0,.55),0_2px_6px_rgba(0,0,0,.4),inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_10%,transparent)] [&_.ab-press]:![transform:none]';
/** the rows a dragged one passes slide aside, opening the gap it will land in */
const SLIDING = 'transition-transform duration-150 ease-[var(--ease-t3)] motion-reduce:transition-none';
/** that gap: a sunken well the row's size, where letting go puts it */
const LANDING = 'squircle pointer-events-none absolute inset-x-0 rounded-row bg-[color-mix(in_srgb,var(--ab-fg)_4%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ab-fg)_10%,transparent)] transition-[top] duration-150 ease-[var(--ease-t3)] motion-reduce:transition-none';

/** The chosen row's wash, in place (nothing slides between rows). */
function RowWash() {
  return <span aria-hidden className={cn('squircle pointer-events-none absolute inset-0 rounded-row', ROW_ON)} />;
}

/**
 * Where a row's bot or group lives: `c` its computer (its icon just after the name); `away` it isn't the computer
 * on screen, so a click puts that one on screen first and opens it there, and its threads and menu act there
 * (features/cloud/awayActions.ts); `out` why that computer can't answer now (stopped, offline, on hold): the row is
 * dimmed and says so in its tooltip; `asleep` a cloud computer asleep, which a click wakes: the row looks as it did
 * last, only its chip is quieter and its tooltip says so.
 */
interface Where { c: ComputerEntry; away: boolean; out: string | null; asleep: string | null; solo?: boolean }

/** a dimmed row: the computer it is on can't answer now */
const OUT = 'opacity-55';

/**
 * The computer a bot or group is on, just after its name: the computer's own icon (this Mac's laptop, a cloud, a
 * server) at the name's size in the muted colour, never cut off by a long name. Its name is in the tooltip and is the
 * icon's accessible name.
 */
function DeviceMark({ where, size, className }: { where?: Where; size: number; className?: string }) {
  if (!where || where.solo) return null;
  const tip = where.asleep ? `${where.c.name} · ${where.asleep}` : where.c.name;
  const mark = (
    <span role="img" aria-label={where.out ? `${where.c.name} · ${where.out}` : tip} data-device={where.c.key} className={cn('flex shrink-0', where.asleep && 'opacity-60', className)}>
      <ComputerIcon c={{ ...where.c, pending: false }} size={size} quiet />
    </span>
  );
  return where.out ? mark : <Tooltip label={tip}>{mark}</Tooltip>;
}

/** A bot shared with the team on a team's computer: the people icon at the name's size, in the muted colour. */
function SharedMark({ bot, size, className }: { bot: Bot; size: number; className?: string }) {
  const t = useT();
  if (!bot.shared) return null;
  const label = t('shared.bots.visibility.shared');
  return (
    <Tooltip label={label}>
      <span role="img" aria-label={label} className={cn('flex shrink-0 text-muted', className)}>
        <Icon icon={Users} size={size} />
      </span>
    </Tooltip>
  );
}

/** A dimmed row's tooltip: its computer, and why it can't answer. */
function OutTip({ where, children }: { where?: Where; children: ReactElement<{ onMouseEnter?: (e: MouseEvent) => void }> }) {
  if (!where?.out) return children;
  return <Tooltip label={`${where.c.name} · ${where.out}`} side="right">{children}</Tooltip>;
}

/** Opens a bot on another computer: that one goes on screen first (a sleeping cloud computer wakes), then its chat. */
function openAway(where: Where, bot: Bot, main: Thread | undefined): void {
  void openOnComputer(where.c.key, { botId: bot.id, ...(main ?? bot.mainThreadId ? { threadId: main?.id ?? bot.mainThreadId } : {}) });
}

/** how long a group's member stays live after its work, to ease back to rest */
const FACE_REST_MS = 1200;

/** A group's member: still, except while it works on the web. */
function GroupFace({ bot, size, works }: { bot: Bot; size: number; works: boolean }) {
  const on = IS_WEB && works;
  const [live, setLive] = useState(on);
  useEffect(() => {
    if (on) { setLive(true); return; }
    const done = setTimeout(() => setLive(false), FACE_REST_MS);
    return () => clearTimeout(done);
  }, [on]);
  return <BotAvatar bot={bot} size={size} still={!on && !live} compact={on || live} mood={on ? 'working' : 'rest'} cheer={false} className="ab-bot-calm" />;
}

/**
 * A group's picture. In the sidebar its members sit on the corners of a shape that slowly turns, each bot upright
 * (Reduce motion holds it still); an empty group shows the people icon. The room's header (`bare`, a breadcrumb's
 * size, too small for a shape) lays every member in a row, each next one over the one before. On the web a member that
 * is `working` (bot ids) moves as it does in its own row.
 */
export function GroupTile({ members, working, size = AVATAR, bare = false }: { members: Bot[]; working?: readonly string[]; size?: number; bare?: boolean }) {
  const tile = useRef<HTMLSpanElement>(null);
  useOffscreenPause(tile, !bare && members.length > 1);
  if (!members.length) return <span className="grid shrink-0 place-items-center text-muted" style={{ width: size, height: size }}><Icon icon={Users} size={Math.round(size * 0.5)} /></span>;
  if (!bare) {
    const shown = members.slice(0, GROUP_TILE_MAX);
    const { avatar, points } = groupTileLayout(shown.length, size);
    const spin = shown.length > 1;
    const turn = `${GROUP_TILE_TURN_S}s linear infinite`;
    return (
      <span ref={tile} aria-hidden className={cn('relative block shrink-0', spin && 'ab-idle-loop motion-reduce:!animate-none')} style={{ width: size, height: size, ...(spin ? { animation: `ab-orbit ${turn}` } : {}) }}>
        {shown.map((b, k) => (
          <span key={b.id} className="absolute grid place-items-center" style={{ left: points[k]!.x - avatar / 2, top: points[k]!.y - avatar / 2, width: avatar, height: avatar }}>
            <span className={cn('grid place-items-center', spin && 'motion-reduce:!animate-none')} style={spin ? { animation: `ab-orbit-upright ${turn}` } : undefined}>
              <GroupFace bot={b} size={avatar} works={!!working?.includes(b.id)} />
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
          <GroupFace bot={b} size={size} works={!!working?.includes(b.id)} />
        </span>
      ))}
    </span>
  );
}

/** The roster's folders, for the rows' Move to folder: every folder in order, and whether the computer on screen keeps them. */
const FolderCtx = createContext<{ names: readonly string[]; on: boolean }>({ names: [], on: false });

/** A row's Move to folder › (rowMenus.ts), where folders are kept. */
function useFolderMove(row: FiledRow): FolderMove | undefined {
  const f = useContext(FolderCtx);
  if (!f.on) return undefined;
  const filed = ('bot' in row ? row.bot.folder : row.group.folder) ?? '';
  return {
    current: filed ? f.names.find((n) => sameFolder(n, filed)) ?? filed : '',
    names: f.names,
    move: (name) => void moveToFolder(row, name),
    create: () => ui.openModal({ kind: 'folder', onSave: (name) => newFolder(name, row) }),
  };
}

/** where a row's bot or group is filed from: its computer, and whether that one is on screen */
const filedFrom = (where: Where | undefined): { key: string; here: boolean } => ({ key: where?.c.key ?? 'local', here: !where?.away });

/** A group of bots in the roster: its members on a turning shape, its name, the room's last line, who is working. */
function GroupRow({ group, selected, members: theirs, where }: { group: Group; selected: boolean; members?: Bot[]; where?: Where }) {
  const t = useT();
  const here = useStore((s) => s.bots);
  const bots = theirs ?? here;
  const members = group.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  // another computer's group, followed or from its saved copy: who was working last, as its own view shows
  const working = group.working.map((id) => bots.find((b) => b.id === id)?.name).filter(Boolean) as string[];
  const open = () => (where?.away ? void openOnComputer(where.c.key, { groupId: group.id }) : ui.selectGroup(group.id));
  // a member waiting on you in the room: the chip a bot's own row has
  const waits = useStore((s) => IS_WEB && !where?.away && groupWaits(s, group.id));
  const asks = useStore((s) => waits && s.pendingPermissions.some((p) => !p.resolvedAt && groupThreadOf(s, p.threadId)?.groupId === group.id));
  const items = useGroupMenu(group, where);
  return (
    <div
      onContextMenu={contextMenu(items)}
      className={cn('group/row ab-within squircle relative flex w-full items-center rounded-row', !selected && ROW_HOVER)}
    >
      {selected ? <RowWash /> : null}
      <OutTip where={where}>
      <button type="button" aria-current={selected || undefined} data-chat-row onClick={open} className={cn(ROW_BUTTON, where?.out && OUT)}>
        <span className="relative grid size-9 shrink-0 place-items-center">
          <GroupTile members={members} working={group.working} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex min-w-0 items-center gap-2">
            <span dir="auto" className={ROW_NAME}>{group.name}</span>
            <DeviceMark where={where} size={ROW_MARK} className="-ms-0.5" />
            {waits ? <><span className="min-w-1 flex-1" /><NeedsYouChip kind={asks ? 'review' : 'answer'} /></> : null}
          </span>
          <span dir="auto" className={cn(ROW_PREVIEW, PREVIEW_INK)}>
            {working.length ? t('nav.group.working', { names: working.join(', ') }) : group.lastMessagePreview || members.map((b) => b.name).join(', ') || t('sidebar.noBots')}
          </span>
        </span>
      </button>
      </OutTip>
      <RowMenuButton label={t('nav.group.actions', { name: group.name })} items={items} />
    </div>
  );
}

/**
 * A group's actions (rowMenus.ts), at the pointer on a right-click on its row or tile and behind the keyboard's menu
 * button; on a computer not on screen, that one goes on screen with the room open first.
 */
function useGroupMenu(group: Group, where?: Where): MenuItems {
  // a computer from before groups could be pinned: no Pin there (it would never stick)
  const pinsHere = useStore((s) => !!s.system?.groupPins);
  const away = where?.away ? where.c.key : null;
  const there = (fn: () => unknown) => (away ? void actOn(away, { groupId: group.id }, fn) : void fn());
  const folder = useFolderMove({ ...filedFrom(where), group });
  return groupMenuItems({
    pinned: !!group.pinned,
    pins: away ? true : pinsHere,
    ...(folder ? { folder } : {}),
    on: {
      open: () => (away ? void openOnComputer(away, { groupId: group.id }) : ui.selectGroup(group.id)),
      pin: () => there(() => updateGroup(group.id, { pinned: !group.pinned })),
      edit: () => there(() => ui.openModal({ kind: 'group', groupId: group.id })),
      remove: () => there(() => deleteGroup(group)),
    },
  });
}

/** A row's menu behind a button that only shows for keyboard focus (the pointer right-clicks the row instead). */
function RowMenuButton({ label, items, className }: { label: string; items: MenuItems; className?: string }) {
  return (
    <span className={cn('pointer-events-none absolute opacity-0 transition-opacity focus-within:pointer-events-auto focus-within:opacity-100', className ?? 'top-1/2 end-1.5 -translate-y-1/2')}>
      <Menu
        trigger={(p) => <Button {...p} size="icon-xs" variant="ghost" icon={ChevronRight} aria-label={label} className="bg-[var(--ab-popover)] shadow-[0_1px_3px_rgba(0,0,0,.12)]" />}
        items={items}
      />
    </span>
  );
}

/**
 * A pinned group at the top of the roster, beside the pinned bots: its members' tile large, its name under it; the
 * open one filled like a selected row. Right-click for its actions (Unpin…).
 */
function GroupPinTile({ group, selected, members: theirs, where }: { group: Group; selected: boolean; members?: Bot[]; where?: Where }) {
  const here = useStore((s) => s.bots);
  const bots = theirs ?? here;
  const members = group.botIds.map((id) => bots.find((b) => b.id === id)).filter((b): b is Bot => !!b);
  const t = useT();
  const items = useGroupMenu(group, where);
  return (
    <div
      onContextMenu={contextMenu(items)}
      className={cn('group/tile', TILE, selected ? ROW_ON : ROW_HOVER)}
    >
      <OutTip where={where}>
      <button
        type="button"
        aria-current={selected || undefined}
        data-chat-row
        onClick={() => (where?.away ? void openOnComputer(where.c.key, { groupId: group.id }) : ui.selectGroup(group.id))}
        className={cn(TILE_BUTTON, where?.out && OUT)}
      >
        <span className="relative grid place-items-center" style={{ width: PINNED_AVATAR, height: PINNED_AVATAR }}>
          <GroupTile members={members} working={group.working} size={PINNED_AVATAR} />
        </span>
        <span className="flex max-w-full min-w-0 items-center gap-1">
          <span className={TILE_NAME}>{group.name}</span>
          <DeviceMark where={where} size={TILE_MARK} />
        </span>
      </button>
      </OutTip>
      <RowMenuButton label={t('nav.group.actions', { name: group.name })} items={items} className="top-1.5 end-1.5" />
    </div>
  );
}

/** A row of the list, and under it what went wrong with something pressed on it (components/ui/Said.tsx). */
function SaidRow({ of, children }: { of: string; children: ReactNode }) {
  const said = useSpot('row', of);
  return <div {...said.here}>{children}<SaidHere spot={said} className="ps-14 pe-2 pt-0.5 pb-1.5" /></div>;
}

/**
 * A bot: its latest message (from whichever of its threads), an unread dot for any of them, its presence. Clicking it
 * opens its main thread (its current one, where Telegram and turns that name no thread go); the chevron shows or
 * hides its threads under it. While they show, the open thread's row carries the wash instead of the bot's and each
 * thread its own status; closed, the end of its name line shows the strongest of them (waiting on you, working, unread).
 */
function BotRow({ bot, latest, main, selected, unread, presence, expanded, onToggle, onOpen, where, threadsOf }: {
  bot: Bot; latest: Thread | undefined; main: Thread | undefined; selected: boolean; unread: boolean; presence: BotPresence;
  where?: Where;
  /** its chats on its computer (useBotMenu) */
  threadsOf: () => readonly Thread[];
  /** its threads are listed under it (undefined: it has none to list, so no chevron) */
  expanded: boolean | undefined; onToggle: () => void;
  /** the row is about to open `threadId` (its list stays as it is) */
  onOpen: (threadId: string | null) => void;
}) {
  const t = useT();
  const work = useRowMood(where, presence === 'working' ? bot.id : undefined);
  const kind = useWorkKind(where?.away || presence !== 'working' ? undefined : bot.id);
  const mainOnScreen = useStore((s) => !where?.away && !!bot.mainThreadId && s.selectedThreadId === bot.mainThreadId);
  const menu = useBotMenu({ bot, where, chat: main ?? latest, unread, threadsOf });
  // a message of its waiting on a usage limit (`Thread.held`): a clock chip and "Waiting for limit · 16:40"
  const held = threadsOf().find((x) => x.held)?.held;
  // waiting on you: an amber chip (Review, Answer) and, under the name, the step or the question it waits on
  const ask = useStore((s) => (where?.away ? undefined : waitingAsk(s.pendingPermissions, bot.id)));
  const need = presence === 'needs-you' ? needOf(ask, threadsOf().find((x) => x.id === ask?.threadId || x.status === 'waiting') ?? latest) : null;
  return (
    <div
      onContextMenu={contextMenu(menu)}
      className={cn(
        'group/row ab-within squircle relative flex w-full items-center rounded-row [anchor-scope:--bot-chevron]',
        !(selected && (!expanded || mainOnScreen)) && ROW_HOVER,
      )}
    >
      {selected && (!expanded || mainOnScreen) ? <RowWash /> : null}
      <OutTip where={where}>
      <button
        type="button"
        aria-current={selected || undefined}
        data-chat-row
        onClick={() => {
          if (where?.away) { openAway(where, bot, main); return; }
          onOpen(main?.id ?? threadFor(getState(), bot.id));
          if (main) void openThread(main.id);
          else openBot(bot.id);
        }}
        className={cn(ROW_BUTTON, where?.out && OUT)}
      >
        <BotAvatar bot={bot} size={AVATAR} presence={IS_WEB && need && !expanded ? null : presence} badge compact mood={presence === 'working' ? work ?? 'working' : presence ?? undefined} work={kind} />
        {IS_WEB && presence === 'working' ? <span className="sr-only">{t('shared.roster.working')}</span> : null}
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex min-w-0 items-center gap-px">
              <span dir="auto" className={ROW_NAME}>{bot.name}</span>
              <DeviceMark where={where} size={ROW_MARK} className="ms-1.5" />
              <SharedMark bot={bot} size={ROW_MARK} className="ms-1.5" />
              {need && !expanded ? null : <TitleTag title={bot.title} className="ms-1.5" />}
              {expanded === undefined ? null : <span aria-hidden className="h-[18px] w-7 shrink-0 [anchor-name:--bot-chevron]" />}
            </span>
            <span className="min-w-1 flex-1" />
            {expanded ? null : held && !presence ? <LimitChip held={held} /> : need ? <NeedsYouChip kind={need.kind} /> : <StatusMark mark={presence === 'working' ? null : unread ? 'unread' : null} />}
          </span>
          <span dir="auto" className={cn(ROW_PREVIEW, unread ? 'text-fg-2' : PREVIEW_INK)}>
            {held && !presence ? heldLine(held) : need ? need.line : rosterPreview(bot, latest, presence)}
          </span>
        </span>
      </button>
      </OutTip>
      {expanded === undefined ? null : (
        <button type="button" aria-label={t('nav.botThreads', { name: bot.name })} aria-expanded={expanded} onClick={onToggle} className={CHEVRON}>
          <Icon icon={ChevronDown} size={14} className={cn('transition-transform duration-200 motion-reduce:transition-none', !expanded && '-rotate-90 rtl:rotate-90')} />
        </button>
      )}
      <RowMenuButton label={t('sidebar.actions', { name: bot.name })} items={menu} />
    </div>
  );
}

/** A working bot's mood on its picture: the store's for the computer on screen, its followed list's for another (features/cloud/rosters.ts). */
function useRowMood(where: Where | undefined, botId: string | undefined) {
  const here = useWorkMood(where?.away ? undefined : botId);
  const away = useAwayMood(where?.away ? where.c.key : undefined, botId);
  return where?.away ? away : here;
}

/**
 * A bot's actions (rowMenus.ts), at the pointer on a right-click on its row or tile and behind the keyboard's menu
 * button. On a computer not on screen they act there (features/cloud/awayActions.ts): a pin goes at once where its
 * link takes it; the rest put that computer on screen with the bot open first, as opening the row does.
 */
function useBotMenu({ bot, where, chat, unread, threadsOf }: {
  bot: Bot; where?: Where;
  /** the chat it opens on, the one Mark as unread marks */
  chat: Thread | undefined;
  unread: boolean;
  /** its chats on its computer, the ones Mark as read clears */
  threadsOf: () => readonly Thread[];
}): MenuItems {
  // a remote computer's workspace folder can't open in this Mac's Finder
  const remote = useCloudLink((s) => (where?.away ? where.c.key !== 'local' : s.computer === 'cloud'));
  const groupsHere = useStore((s) => s.groupsSupported);
  // the chat on screen reads itself at once: marking it unread wouldn't stick
  const onScreen = useStore((s) => !where?.away && !!s.selectedThreadId && s.threads.some((x) => x.id === s.selectedThreadId && x.botId === bot.id));
  const t = useT();
  const away = where?.away ? where.c.key : null;
  const there = (fn: () => unknown) => (away ? void actOn(away, { botId: bot.id }, fn) : void fn());
  const folder = useFolderMove({ ...filedFrom(where), bot });
  // another computer it can move to (one being made here has nothing to move yet)
  const here = useCloudLink((s): ComputerKey => (s.computer === 'cloud' ? (s.team ? `cloud:${s.team}` : 'cloud') : 'local'));
  const canMove = useCloud((s) => moveTargets(here, s.view).length > 0) && !isLocalId(bot.id);
  const canDuplicate = !isLocalId(bot.id) && serverHas(DUPLICATE_FEATURE);
  return botMenuItems({
    ...(folder ? { folder } : {}),
    name: bot.name,
    pinned: !!bot.pinned,
    unread,
    canMarkUnread: !!chat && !onScreen,
    groups: away ? true : groupsHere,
    workspace: !remote,
    on: {
      open: () => {
        if (where?.away) { openAway(where, bot, chat); return; }
        if (chat) void openThread(chat.id);
        else openBot(bot.id);
      },
      rename: () => there(() => ui.openModal({ kind: 'rename-bot', botId: bot.id })),
      edit: () => there(() => openBotDetails(bot.id)),
      pin: () => (away ? pinAway(away, bot, !bot.pinned) : void setPinned(bot, !bot.pinned)),
      markRead: () => { for (const x of threadsOf()) ui.markRead(x.id); },
      markUnread: () => { if (chat) ui.markUnread(chat.id); },
      makeGroup: () => there(() => { if (getState().groupsSupported) ui.openModal({ kind: 'group', withBotId: bot.id }); }),
      openWorkspace: () => (away ? void localGateway().call('system.openPath', { path: bot.workspace }).catch(() => undefined) : void call('system.openPath', { path: bot.workspace })),
      copyId: () => void navigator.clipboard.writeText(bot.id).then(
        () => pushDone({ title: t('ui.code.copied'), level: 'success' }),
        () => pushToast({ title: t('ctx.copyFailed'), level: 'error' }),
      ),
      remove: () => there(() => deleteBot(bot, { body: t('sidebar.deleteBot.body'), confirmLabel: t('common.delete') })),
      ...(away ? {} : { exportFile: () => void exportBot(bot), ...(canMove ? { move: () => openMoveBot(bot) } : {}), ...(canDuplicate ? { duplicate: () => void duplicateBot(bot) } : {}) }),
    },
  });
}

/**
 * A pinned bot at the top of the roster: its avatar large with its presence, its name under it; the open one filled
 * like a selected row. A reply you haven't seen puts a blue dot where the presence dot sits, at the avatar's
 * bottom-right, while the bot isn't working or waiting on you. Right-click for its actions (Unpin…).
 */
function BotTile({ bot, main, selected, unread, presence, where, threadsOf }: { bot: Bot; main?: Thread; selected: boolean; unread: boolean; presence: BotPresence; where?: Where; threadsOf: () => readonly Thread[] }) {
  const t = useT();
  const work = useRowMood(where, presence === 'working' ? bot.id : undefined);
  const kind = useWorkKind(where?.away || presence !== 'working' ? undefined : bot.id);
  const menu = useBotMenu({ bot, where, chat: main, unread, threadsOf });
  return (
    <div
      onContextMenu={contextMenu(menu)}
      className={cn('group/tile', TILE, selected ? ROW_ON : ROW_HOVER)}
    >
      <OutTip where={where}>
      <button
        type="button"
        aria-current={selected || undefined}
        data-chat-row
        onClick={() => (where?.away ? openAway(where, bot, main) : openBot(bot.id))}
        className={cn(TILE_BUTTON, where?.out && OUT)}
      >
        <span className="relative">
          <BotAvatar bot={bot} size={PINNED_AVATAR} presence={presence} badge compact mood={presence === 'working' ? work ?? 'working' : undefined} work={kind} />
          {IS_WEB && presence ? <span className="sr-only">{t(presence === 'working' ? 'shared.roster.working' : 'shared.roster.needsYou')}</span> : null}
          {unread && !presence ? (
            <span role="img" aria-label={t('sidebar.unread')} className={TILE_UNREAD} />
          ) : null}
        </span>
        <span className="flex max-w-full min-w-0 flex-col items-center gap-0.5">
          <span className="flex max-w-full min-w-0 items-center gap-1">
            <span className={TILE_NAME}>{bot.name}</span>
            <DeviceMark where={where} size={TILE_MARK} />
            <SharedMark bot={bot} size={TILE_MARK} />
          </span>
          <TitleTag title={bot.title} className="max-w-full" />
        </span>
      </button>
      </OutTip>
      <RowMenuButton label={t('sidebar.actions', { name: bot.name })} items={menu} className="top-1.5 end-1.5" />
    </div>
  );
}

/**
 * A folder in the roster: its name on a quiet header line that folds it (this window remembers which are folded), then
 * the bots and groups filed in it. Right-click the header (or its keyboard menu button) to rename or remove it; a
 * folder stays while empty. Its header drags it up or down among the folders, with everything in it.
 */
function FolderSection({ name, count, folded, onToggle, rows, handle, children }: {
  name: string; count: number; folded: boolean; onToggle: () => void;
  /** the header's press area for dragging the folder (FolderList) */
  handle: object;
  /** every bot and group listed, for a rename or removal to follow */
  rows: () => readonly FiledRow[];
  children: ReactNode;
}) {
  const t = useT();
  const items: MenuItems = [
    { label: t('folders.rename'), icon: Pencil, onSelect: () => ui.openModal({ kind: 'folder', name, onSave: (to) => renameFolder(name, to, rows()) }) },
    { label: t('folders.remove'), icon: FolderMinus, onSelect: () => void removeFolder(name, rows()) },
  ];
  return (
    <div data-folder={name}>
      <div {...handle} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onContextMenu={contextMenu(items)} className={cn('group/folder squircle relative flex w-full items-center rounded-row', ROW_HOVER)}>
        <button type="button" aria-expanded={!folded} onClick={onToggle} className={FOLDER_HEAD}>
          <Icon icon={Folder} size={16} className="shrink-0 text-muted" />
          <span dir="auto" className="min-w-0 truncate text-ui font-medium tracking-ui text-fg-2">{name}</span>
          {folded && count ? <span className="shrink-0 text-note tabular-nums text-muted/80">{count}</span> : null}
          <Icon icon={ChevronDown} size={14} className={cn('shrink-0 text-muted opacity-0 transition-[opacity,transform] duration-200 group-hover/folder:opacity-100 group-data-focus-visible/folder:opacity-100 motion-reduce:transition-none', folded && '-rotate-90 opacity-100 rtl:rotate-90')} />
        </button>
        <RowMenuButton label={t('sidebar.actions', { name })} items={items} />
      </div>
      {folded ? null : children}
    </div>
  );
}

/** The folders, each dragged by its header up or down among them (or ⌥↑ ⌥↓); their order is kept on the computer on screen. */
function FolderList({ names, render }: { names: readonly string[]; render: (name: string, handle: object) => ReactNode }) {
  const listRef = useRef<HTMLUListElement>(null);
  const { drag, rowProps } = useRowDrag({
    rows: () => Array.from(listRef.current?.querySelectorAll<HTMLElement>(':scope > li[data-folder-row]') ?? []),
    onDrop: (from, to) => void orderFolders(moveFolder(names, from, to)),
  });
  if (!names.length) return null;
  return (
    <ul ref={listRef} className="relative flex flex-col gap-1">
      {drag ? <li aria-hidden className={LANDING} style={{ top: drag.at, height: drag.height }} /> : null}
      {names.map((name, i) => {
        const lifted = drag?.from === i;
        const dy = drag ? (lifted ? drag.dy : slideOf(i, drag.from, drag.slot, drag.step)) : 0;
        return (
          <li key={`folder:${name}`} data-folder-row className={cn(lifted ? LIFTED : drag && SLIDING)} style={drag ? { transform: `translateY(${dy}px)` } : undefined}>
            {render(name, rowProps(i))}
          </li>
        );
      })}
    </ul>
  );
}

/** a folder's header: a one-line row, its name a step quieter than a bot's */
const FOLDER_HEAD = 'ab-press squircle no-drag flex h-control min-w-0 flex-1 items-center gap-2 rounded-row px-2.5 text-start outline-none';

/**
 * A list of bot rows that drag up or down among themselves (or ⌥↑ ⌥↓), each taking its new place on its own computer:
 * the bots outside folders, or one folder's. `item` draws a row's insides and what follows it (its threads).
 */
function BotList({ rows, hereKey, item, children }: {
  rows: readonly BotListing[]; hereKey: string;
  item: (r: BotListing) => { row: ReactNode; after: ReactNode };
  /** rows after the bots that don't drag (the groups) */
  children?: ReactNode;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const { drag, rowProps } = useRowDrag({
    rows: () => Array.from(listRef.current?.querySelectorAll<HTMLElement>(':scope > li[data-bot-row]') ?? []),
    onDrop: (from, to) => moveBot(rows, from, to, hereKey),
  });
  return (
    <ul ref={listRef} className="relative flex flex-col gap-px">
      {drag ? <li aria-hidden className={LANDING} style={{ top: drag.at, height: drag.height }} /> : null}
      {rows.map((r, i) => {
        const lifted = drag?.from === i;
        const dy = drag ? (lifted ? drag.dy : slideOf(i, drag.from, drag.slot, drag.step)) : 0;
        const { row, after } = item(r);
        return (
          <li key={`${r.key}/${r.bot.id}`} data-bot-row className={cn(lifted ? LIFTED : drag && SLIDING)} style={drag ? { transform: `translateY(${dy}px)` } : undefined}>
            <div {...rowProps(i)} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown">{row}</div>
            {after}
          </li>
        );
      })}
      {children}
    </ul>
  );
}

/**
 * The top strip's round buttons (search, +), Connect apps and the rail's account button are the app's secondary button (components/ui/Button.tsx): an
 * ink fill with a hairline edge (index.css `.ab-edge`), a light step deeper under the pointer, and a dark one
 * while pressed or while what they open is open.
 */
export const RAISED = 'ab-edge bg-surface-2 hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
export const RAISED_ON = 'bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';

/**
 * + : a click makes a bot (owner, 18 Dec: "by default new bot"), on the computer the filter picks (put on screen
 * first, as picking it did; with every computer shown and two or more of them, the dialog's own computer). A right
 * click opens the menu of everything it makes: a bot (with a submenu of the computers when there are several), a group
 * on the computer on screen, once it has bots and keeps groups, and a folder where folders are kept.
 */
function NewMenu() {
  const t = useT();
  const { computers: all } = useComputers();
  const computers = listedComputers(all);
  const filter = shownFilter(useComputerFilter((s) => s.key), computers);
  const groupsHere = useStore((s) => s.groupsSupported && s.bots.length > 0);
  const foldersHere = useStore((s) => !!s.system?.rosterFolders);
  const open = computers.filter((c) => !c.pending);
  const one = filter ? computers.find((c) => c.key === filter) : open.length > 1 ? null : open[0];
  const newBot = () => (one ? void newBotOn(one) : ui.openModal({ kind: 'new-bot' }));
  const items = newMenuItems({
    computers: one || !open.length ? undefined : open.map((c) => ({ label: c.name, leading: <span className="grid size-4 place-items-center text-fg-2"><ComputerIcon c={c} size={15} /></span>, onSelect: () => void newBotOn(c) })),
    groups: groupsHere,
    folders: foldersHere,
    on: {
      bot: newBot,
      group: () => ui.openModal({ kind: 'group' }),
      folder: () => ui.openModal({ kind: 'folder', onSave: (name) => newFolder(name) }),
    },
  });
  return (
    <Tooltip label={t('sidebar.newBot')}>
      <button type="button" aria-label={t('sidebar.newBot')} onClick={newBot} onContextMenu={contextMenu(items)} className={cn('flex shrink-0', STRIP_BUTTON, RAISED)}>
        <Icon icon={Plus} size={16} />
      </button>
    </Tooltip>
  );
}

/** Opens the sidebar again from its folded strip (⌘B / Ctrl+B does too). */
function UnfoldButton() {
  const t = useT();
  const label = t('sidebar.unfold');
  return (
    <Tooltip label={label} keys={commandLabel('sidebar')} side="right">
      <button type="button" aria-label={label} aria-expanded={false} aria-keyshortcuts="Meta+B Control+B" onClick={() => setSidebarFolded(false)} className={cn(STRIP_BUTTON, RAISED)}>
        <Icon icon={SidebarLeft} size={16} className="rtl:-scale-x-100" />
      </button>
    </Tooltip>
  );
}

/**
 * The strip's buttons: an avatar on a rounded square like the rail's, quiet at rest, the light fill under the pointer,
 * the darker one while pressed and for the one on screen.
 */
const STRIP_BOT = 'ab-press squircle no-drag relative grid size-11 shrink-0 place-items-center rounded-[12px] outline-none hover:bg-[color-mix(in_srgb,var(--ab-fg)_7.5%,transparent)] active:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
const STRIP_ON = 'ab-edge bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--ab-fg)_12%,transparent)]';
/** a reply not seen yet: the blue dot where the presence dot sits */
const STRIP_UNREAD = 'absolute end-[3px] bottom-[3px] size-2.5 rounded-full bg-unread ring-2 ring-[var(--ab-coat-solid,var(--ab-bg))]';
/** the hairline between the pinned bots, the rest and the groups */
const STRIP_RULE = 'my-1 h-px w-6 shrink-0 bg-[color-mix(in_srgb,var(--ab-fg)_10%,transparent)]';

/** A bot in the folded strip: its avatar with its presence, its name in the tooltip; a click opens it as its row would. */
function StripBot({ r, selected, where }: { r: BotListing; selected: boolean; where?: Where }) {
  const t = useT();
  const work = useRowMood(where, r.presence === 'working' ? r.bot.id : undefined);
  const doing = IS_WEB && r.presence ? t(r.presence === 'working' ? 'shared.roster.working' : 'shared.roster.needsYou') : null;
  return (
    <Tooltip label={where?.out ? `${r.bot.name} · ${where.out}` : r.bot.name} side="right">
      <button
        type="button"
        aria-label={doing ? `${r.bot.name}, ${doing}` : r.bot.name}
        aria-current={selected || undefined}
        data-chat-row
        onClick={() => {
          if (where?.away) { openAway(where, r.bot, r.chat); return; }
          if (r.chat) void openThread(r.chat.id);
          else openBot(r.bot.id);
        }}
        className={cn(STRIP_BOT, selected && STRIP_ON, where?.out && OUT)}
      >
        <BotAvatar bot={r.bot} size={AVATAR} presence={r.presence} badge compact mood={r.presence === 'working' ? work ?? 'working' : undefined} />
        {r.unread && !r.presence ? <span aria-hidden className={STRIP_UNREAD} /> : null}
      </button>
    </Tooltip>
  );
}

/** A group in the folded strip: its members' tile, its name in the tooltip. */
function StripGroup({ g, selected, where }: { g: GroupListing; selected: boolean; where?: Where }) {
  const t = useT();
  return (
    <Tooltip label={g.group.name} side="right">
      <button
        type="button"
        aria-label={IS_WEB && g.group.working.length ? `${g.group.name}, ${t('shared.roster.working')}` : g.group.name}
        aria-current={selected || undefined}
        data-chat-row
        onClick={() => (where?.away ? void openOnComputer(where.c.key, { groupId: g.group.id }) : ui.selectGroup(g.group.id))}
        className={cn(STRIP_BOT, selected && STRIP_ON, where?.out && OUT)}
      >
        <GroupTile members={g.members} working={g.group.working} />
      </button>
    </Tooltip>
  );
}

/**
 * The sidebar folded: a strip of the bots' avatars beside the rail, the pinned ones first, then every other bot, then
 * the groups, each with its presence and unread dot; the one on screen sits on the rail's darker square. The button
 * at its foot (in the row of tabs where there is one, TabRow.tsx) or ⌘B opens the sidebar again. The top is the window's drag area, clear of macOS's window buttons (a browser tab has neither).
 */
function FoldedStrip({ rows, groups, selected, wheres }: {
  rows: { pinned: BotListing[]; listed: BotListing[] };
  groups: GroupListing[];
  selected: { botId: string | null; groupId: string | null };
  wheres: Record<string, Where>;
}) {
  const t = useT();
  const [scroller, edges] = useScrollEdges();
  const rule = (show: boolean) => (show ? <li aria-hidden className={STRIP_RULE} /> : null);
  return (
    <aside data-list="folded" className="relative flex h-full shrink-0 flex-col" style={{ width: FOLDED_WIDTH }}>
      {IS_WEB ? null : <div className="drag h-16 shrink-0" />}
      <nav ref={scroller} data-drag-scroll className={cn('min-h-0 flex-1 overflow-y-auto pb-2 [scrollbar-width:none]', IS_WEB ? 'pt-1' : 'pt-2')} style={fadeStyle(edges)} aria-label={t('sidebar.bots')} data-steady={IS_WEB || undefined}>
        <ul className="flex flex-col items-center gap-1">
          {rows.pinned.map((r) => <li key={`${r.key}/${r.bot.id}`}><StripBot r={r} selected={r.here && selected.groupId === null && r.bot.id === selected.botId} where={wheres[r.key]} /></li>)}
          {rule(!!rows.pinned.length && !!(rows.listed.length || groups.length))}
          {rows.listed.map((r) => <li key={`${r.key}/${r.bot.id}`}><StripBot r={r} selected={r.here && selected.groupId === null && r.bot.id === selected.botId} where={wheres[r.key]} /></li>)}
          {rule(!!rows.listed.length && !!groups.length)}
          {groups.map((g) => <li key={`${g.key}/${g.group.id}`}><StripGroup g={g} selected={g.here && g.group.id === selected.groupId} where={wheres[g.key]} /></li>)}
        </ul>
      </nav>
      {TAB_ROW ? null : <div className="flex shrink-0 justify-center pt-1.5 pb-2"><UnfoldButton /></div>}
    </aside>
  );
}

/**
 * Opens the Marketplace on its Apps: a full-width pill pinned at the foot of the bots' column, under the cards that come
 * and go above it. It and the rail's account circle are one row: 36px tall, with 8px around and between them.
 */
function ConnectApps() {
  const t = useT();
  return (
    <div className="flex shrink-0 items-center px-2 pt-1.5 pb-2">
      <button
        type="button"
        onClick={() => openMarketApps()}
        className={cn(
          'ab-press ab-pill squircle no-drag flex h-control-lg min-w-0 flex-1 items-center justify-center gap-2 rounded-control px-3 text-ui font-medium tracking-ui text-fg focus-visible:outline-none',
          RAISED,
        )}
      >
        <span className="truncate">{t('nav.connectApps')}</span>
        <AppStack />
      </button>
    </div>
  );
}

/** a few of the apps that connect, shown on the Connect apps button: their logos ship with the app, so the button is whole from the first frame and offline */
const STACK_APPS = [gmailLogo, slackLogo, notionLogo, githubLogo];
const STACK_TILE = 20;
const STACK_STEP = 17;
/** a tile's edge under the next one: cut away 1.5px around it, so the button's own fill shows between them whatever it is */
const STACK_CUT = `radial-gradient(circle at ${STACK_STEP + STACK_TILE / 2}px 50%, transparent ${STACK_TILE / 2 + 1.25}px, #000 ${STACK_TILE / 2 + 1.75}px)`;

/** Those apps' logos as a row of small round tiles, each just under the next, with every logo whole. */
function AppStack() {
  return (
    <span aria-hidden dir="ltr" className="flex shrink-0 items-center">
      {STACK_APPS.map((logo, i) => (
        <span
          key={logo}
          className="grid shrink-0 place-items-center rounded-full bg-white"
          style={{ width: STACK_TILE, height: STACK_TILE, marginInlineEnd: i < STACK_APPS.length - 1 ? STACK_STEP - STACK_TILE : 0, maskImage: i < STACK_APPS.length - 1 ? STACK_CUT : undefined }}
        >
          <img src={logo} alt="" draggable={false} className="size-[58%] object-contain" />
        </span>
      ))}
    </span>
  );
}

/** the rail's own margin at its right: the sidebar starts in it, so its rows and its foot sit 8px from the rail's buttons */
const RAIL_GAP = 8;

export function Sidebar() {
  const t = useT();
  const [scroller, edges] = useScrollEdges();
  const bots = useStore((s) => s.bots);
  const threads = useStore((s) => s.threads);
  const selectedBotId = useStore((s) => s.selectedBotId);
  const unread = useStore((s) => s.unread);
  const pending = useStore((s) => s.pendingPermissions);
  const width = useStore((s) => s.sidebarWidth);
  const tab = useRailTab((s) => s.tab);
  const narrow = useStore((s) => s.narrow);
  const sidebarFolded = useSidebarFold((s) => s.folded) && !narrow;
  // the cloud computer on screen, its bots not here yet (waking): the roster waits rather than saying "No bots yet"
  const cloudLoading = useCloudLink((s) => s.computer === 'cloud' && !s.ready);
  // paused by its plan: the pane beside it says so (CloudPane)
  const cloudPaused = usePausedCloud();
  /** bots whose threads are listed under them: none when the app opens */
  const [openBots, setOpenBots] = useState(closedBots);
  const expanded = openBots.open;
  const setOpen = (id: string, open: boolean) => setOpenBots((s) => setBotOpen(s, id, open));
  // opening a thread opens its bot's list, so the thread shows where it sits; the one the app opens on doesn't
  const hydrated = useStore((s) => s.hydrated);
  const onScreenThreadId = useStore((s) => (s.selectedGroupId === null ? s.selectedThreadId : null));
  const onScreenBotId = threads.find((x) => x.id === onScreenThreadId)?.botId;
  // (where tabs show chats, a bot's own chat is its row, as when the row is clicked: only another of its threads opens it)
  const ownChat = useStore((s) => TAB_ROW && !!onScreenBotId && chatThreadFor(s, onScreenBotId) === onScreenThreadId);
  useEffect(() => { if (hydrated) setOpenBots((s) => threadShown(s, onScreenThreadId, ownChat ? undefined : onScreenBotId)); }, [hydrated, onScreenThreadId, onScreenBotId, ownChat]);
  /** bots with threads to list: the others get no chevron */
  const withThreads = useMemo(() => new Set(bots.filter((b) => sidebarRows(threads, b).length).map((b) => b.id)), [threads, bots]);
  const awayLists = useRosters((s) => s.lists);
  /** the same of the bots on computers not on screen (their followed lists), by `key/bot id` */
  const awayWithThreads = useMemo(() => {
    const out = new Set<string>();
    for (const [key, r] of Object.entries(awayLists)) for (const b of r.bots) if (sidebarRows(r.threads, b).length) out.add(`${key}/${b.id}`);
    return out;
  }, [awayLists]);

  // every computer's bots in one list (features/cloud/rosters.ts), or the one the filter picks
  const allGroups = useStore((s) => s.groups);
  const groupsSupported = useStore((s) => s.groupsSupported);
  // (a page, or a narrow window's list, has no chat beside it to point at)
  const selectedGroupId = useStore((s) => (s.mainPage || s.narrow ? '' : s.selectedGroupId));
  const { computers: all } = useComputers();
  const computers = listedComputers(all);
  const view = useCloud((s) => s.view);
  const lists = useRosters((s) => s.lists);
  const filter = shownFilter(useComputerFilter((s) => s.key), computers);
  const many = computers.length > 1;
  const shape = computers.map((c) => `${c.key}${c.current ? '*' : ''}${c.pending ? '~' : ''}`).join(' ');
  // (in the web app the places not listed too: the computers button's menu counts what waits there)
  const allShape = all.map((c) => `${c.key}${c.current ? '*' : ''}${c.pending ? '~' : ''}${c.server ?? ''}`).join(' ');
  useEffect(() => { if (all.length > 1) loadRosters(all); }, [allShape]);
  // under All, the awake computers not on screen are followed live (features/cloud/watchList.ts)
  useEffect(() => { watchAll(all.length > 1 && !filter ? all : []); }, [allShape, filter]);
  useEffect(() => () => watchAll([]), []);
  const groupsHere = useMemo(() => (groupsSupported ? allGroups : []), [allGroups, groupsSupported]);
  // places dragged on a computer not on screen, waiting for it (features/cloud/botOrder.ts)
  const waiting = useWaitingOrders((s) => s.waiting);
  const hereKey = computers.find((c) => c.current)?.key ?? 'local';
  const parts = useMemo((): ComputerLists[] => {
    const here: ComputerLists = { key: hereKey, bots: withWaiting(bots, waiting[hereKey]), threads, groups: groupsHere, here: true, live: true };
    if (!many) return [here];
    return computers.flatMap((c): ComputerLists[] => {
      if (filter && c.key !== filter) return [];
      if (c.current) return [here];
      const r = lists[c.key];
      return r ? [{ key: c.key, ...r, bots: withWaiting(r.bots, waiting[c.key]), here: false }] : [];
    });
  }, [shape, many, filter, lists, bots, threads, groupsHere, waiting]);
  useEffect(() => { if (hydrated && !cloudLoading) sendWaiting(hereKey, bots); }, [hydrated, cloudLoading, hereKey, bots, waiting[hereKey]]);
  const { pinned, listed, pinnedGroups, groups, count } = useMemo(
    () => allBots(parts, { unread, waiting: new Set(pending.map((p) => p.threadId)), lastState: true }),
    [parts, unread, pending],
  );
  /** a bot's chats on its computer (Mark as read clears them) */
  const threadsOf = (key: string, botId: string): readonly Thread[] => (parts.find((p) => p.key === key)?.threads ?? []).filter((x) => x.botId === botId);
  // folders: every one the computer on screen keeps, in its order, then names only rows carry; the listed bots and
  // groups filed in one sit under its header, the folders before the rest. A pinned one stays a tile, and its folder
  // stays in the list (empty, if everything in it is pinned).
  const foldersOn = useStore((s) => !!s.system?.rosterFolders);
  const keptFolders = useStore((s) => s.settings?.rosterFolders);
  const order = useMemo(
    () => folderOrder(foldersOn ? keptFolders : [], [...pinned, ...listed].map((r) => r.bot.folder).concat([...pinnedGroups, ...groups].map((g) => g.group.folder))),
    [foldersOn, keptFolders, pinned, listed, pinnedGroups, groups],
  );
  const sections = useMemo(() => inFolders(listed, groups, order, { bot: (r) => r.bot.folder, group: (g) => g.group.folder }), [listed, groups, order]);
  const folderCtx = useMemo(() => ({ names: order, on: foldersOn }), [order, foldersOn]);
  const [folded, setFolded] = useState<ReadonlySet<string>>(loadFolded);
  const toggleFolder = (name: string) => setFolded((prev) => {
    const next = new Set(prev);
    if (!next.delete(name)) next.add(name);
    saveFolded(next);
    return next;
  });
  const filedRows = (): FiledRow[] => [
    ...[...pinned, ...listed].map((r): FiledRow => ({ key: r.key, here: r.here, bot: r.bot })),
    ...[...pinnedGroups, ...groups].map((g): FiledRow => ({ key: g.key, here: g.here, group: g.group })),
  ];
  // where each row's bot lives; its computer's icon shows only when there is more than one computer to tell apart
  const wheres = useMemo(() => {
    const out: Record<string, Where> = {};
    for (const c of computers) out[c.key] = { c, away: !c.current, out: c.current ? null : rowOutOfReach(c, view), asleep: !c.current && asleepNow(c, view) ? outOfReach(c, view) : null, solo: !many || hidesComputers(view, computers) };
    return out;
  }, [shape, many, view, lists, computers.map((c) => c.name + c.warn + (c.server ?? '')).join()]);

  /** a bot's row in a list, and its threads under it while they show */
  const botItem = (r: BotListing) => {
    const threadsHere = r.here ? withThreads.has(r.bot.id) : awayWithThreads.has(`${r.key}/${r.bot.id}`);
    const awayList = r.here ? undefined : awayLists[r.key];
    // a bot on another computer opens and closes on its own (another computer's bot may share its id)
    const openId = r.here ? r.bot.id : `${r.key}/${r.bot.id}`;
    const away: AwayThreads | undefined = awayList ? { key: r.key, threads: awayList.threads, ...(awayList.asks ? { asks: awayList.asks } : {}) } : undefined;
    return {
      row: (
        <SaidRow of={`bot:${r.key}/${r.bot.id}`}><BotRow
          bot={r.bot} latest={r.latest} main={r.chat} selected={r.here && selectedGroupId === null && r.bot.id === selectedBotId} unread={r.unread} presence={r.presence}
          expanded={threadsHere ? expanded.has(openId) : undefined} onToggle={() => setOpen(openId, !expanded.has(openId))}
          onOpen={(id) => setOpenBots((s) => shownFromRow(s, id))}
          where={wheres[r.key]}
          threadsOf={() => threadsOf(r.key, r.bot.id)}
        /></SaidRow>
      ),
      after: <AnimatePresence initial={false}>{threadsHere && expanded.has(openId) ? <BotThreads key="threads" bot={r.bot} away={away} /> : null}</AnimatePresence>,
    };
  };
  const groupItem = (g: GroupListing) => <li key={`${g.key}/${g.group.id}`}><SaidRow of={`group:${g.key}/${g.group.id}`}><GroupRow group={g.group} members={g.here ? undefined : g.members} selected={g.here && g.group.id === selectedGroupId} where={wheres[g.key]} /></SaidRow></li>;

  const said = useSpot('row');
  if (sidebarFolded) {
    const filed = { bots: sections.folders.flatMap((f) => f.bots).concat(sections.bots), groups: sections.folders.flatMap((f) => f.groups).concat(sections.groups) };
    return <FoldedStrip rows={{ pinned, listed: filed.bots }} groups={[...pinnedGroups, ...filed.groups]} selected={{ botId: selectedBotId, groupId: selectedGroupId }} wheres={wheres} />;
  }
  return (
    <aside {...said.here} data-list="open" className={cn('relative flex flex-col', narrow ? 'min-h-0 w-full flex-1' : 'rail-beside h-full shrink-0')} style={narrow ? undefined : { width: width + RAIL_GAP, marginInlineStart: -RAIL_GAP }}>
      <>
        {/* top strip: macOS's traffic lights reach in from the rail at its left; at its right three round buttons, 8px
            apart and off the edges: the computers (ComputerFilter: which computer's bots the list shows, All by default, and Add a
            computer in its menu), search (it opens the ⌘K palette: bots, groups, chats, actions, settings; the roster
            has no field) and +, a menu that makes a bot or a group. ⌘B folds the sidebar to a strip of avatars.
            Connect apps is at the foot. The room between drags the window. */}
        <div className={cn('sidebar-top drag flex shrink-0 items-center justify-end gap-2 pe-2 pl-6', IS_WEB ? 'py-2' : 'h-16')}>
          <ComputerFilter />
          <Tooltip label={t('common.search')} keys={commandLabel('search')}>
            <button
              type="button" aria-label={t('common.search')} onClick={() => ui.openModal({ kind: 'quick' })} className={cn(STRIP_BUTTON, RAISED)}
              onContextMenu={contextMenu(() => [
                { label: t('common.search'), icon: Search, shortcut: commandLabel('search'), onSelect: () => ui.openModal({ kind: 'quick' }) },
                ...(getState().selectedThreadId || getState().selectedGroupId ? [{ label: t('nav.palette.action.find'), icon: Search, shortcut: shortcut('F'), onSelect: openFind }] : []),
              ])}
            >
              <Icon icon={Search} size={15} />
            </button>
          </Tooltip>
          {/* + opens a menu: a new bot or a new group (a group still starts from a bot's menu too, Make a group) */}
          <NewMenu />
        </div>

        {/* one rail: the pinned bots as tiles, the folders, every other bot, then the groups */}
        {tab === 'bots' ? (
        <nav ref={scroller} data-drag-scroll className="min-h-0 flex-1 overflow-y-auto px-2 pt-2 pb-2 [scrollbar-width:none]" style={fadeStyle(edges)} aria-label={t('sidebar.bots')} data-steady={IS_WEB || undefined}>
          {pinned.length || pinnedGroups.length ? (
            <ul className="mb-2 grid grid-cols-3 gap-1" aria-label={t('sidebar.pinned')}>
              {pinned.map((r) => (
                <li key={`${r.key}/${r.bot.id}`} className="min-w-0">
                  <BotTile bot={r.bot} main={r.chat} selected={r.here && selectedGroupId === null && r.bot.id === selectedBotId} unread={r.unread} presence={r.presence} where={wheres[r.key]} threadsOf={() => threadsOf(r.key, r.bot.id)} />
                </li>
              ))}
              {pinnedGroups.map((g) => (
                <li key={`${g.key}/${g.group.id}`} className="min-w-0"><GroupPinTile group={g.group} members={g.here ? undefined : g.members} selected={g.here && g.group.id === selectedGroupId} where={wheres[g.key]} /></li>
              ))}
            </ul>
          ) : null}
          <FolderCtx.Provider value={folderCtx}>
          <FolderList
            names={sections.folders.map((f) => f.name)}
            render={(name, handle) => {
              const f = sections.folders.find((x) => x.name === name)!;
              return (
                <FolderSection
                  name={name} count={f.bots.length + f.groups.length} folded={folded.has(name)} onToggle={() => toggleFolder(name)} handle={handle}
                  rows={() => filedRows().filter((r) => inFolder(r, name))}
                >
                  <BotList rows={f.bots} hereKey={hereKey} item={botItem}>{f.groups.map(groupItem)}</BotList>
                </FolderSection>
              );
            }}
          />
          {sections.folders.length && (sections.bots.length || sections.groups.length) ? <div aria-hidden className="h-1.5" /> : null}
          <BotList rows={sections.bots} hereKey={hereKey} item={botItem}>{sections.groups.map(groupItem)}</BotList>
          </FolderCtx.Provider>
          {!count && !groups.length && !pinnedGroups.length ? (
            cloudPaused ? null
              : cloudLoading ? <div className="flex justify-center px-3 py-8"><Spinner size={14} className="text-muted" /></div>
              : <div className="px-3 py-8 text-center text-ui text-muted">{t('sidebar.noBots')}</div>
          ) : null}
        </nav>
        ) : null}

        <SaidHere spot={said} className="shrink-0 px-4 pt-2 pb-3" />
        <WhatsNewCard />
        <CloudPromoCard />
        <UpdateRow />
        <ConnectApps />
      </>

      {narrow ? null : <ResizeHandle side="right" label={t('sidebar.resize')} width={width} min={SIDEBAR_MIN} max={SIDEBAR_MAX} onWidth={setListWidth} onReset={() => setListWidth(SIDEBAR_WIDTH)} />}
    </aside>
  );
}
