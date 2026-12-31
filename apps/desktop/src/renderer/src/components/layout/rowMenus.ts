/**
 * The sidebar's right-click menus, as rows (Sidebar.tsx draws them at the pointer, and behind the
 * keyboard's menu button on each row). Each reads the row's state and offers what fits it, in one order everywhere:
 * open it; name and edit it; pin, read state and place; what else it has; delete last, set apart. Callers pass the
 * actions, so the same rows run on the computer on screen or on one under All (features/cloud/awayActions.ts).
 */
import { CircleCheck, Copy, CopyPlus, Download, Folder, FolderMinus, FolderOpen, FolderPlus, Mail, MessageCircle, MonitorUp, Pencil, Pin, Settings, Trash2, Users } from '../ui/icons';
import type { MenuItem, MenuItems } from '../ui/Menu';
import { tidy } from '../ui/contextMenuEvents';
import { t } from '../../lib/i18n';
import { commandLabel } from '../../lib/keys';

type Act = () => void;
const sep = 'separator' as const;

/** Move to folder, on a bot's or group's row: the folder it is in, every folder, and the moves */
export interface FolderMove {
  current: string;
  names: readonly string[];
  /** files it in that folder ('' takes it out) */
  move: (name: string) => void;
  /** a new folder, with it in */
  create: Act;
}

/** Move to folder ›: each other folder, a new one, and out of the one it is in. */
function folderItem(f: FolderMove) {
  return {
    label: t('folders.moveTo'), icon: Folder, onSelect: () => {},
    items: [
      ...f.names.filter((n) => n !== f.current).map((n) => ({ label: n, icon: Folder, onSelect: () => f.move(n) })),
      { label: t('folders.newEllipsis'), icon: FolderPlus, onSelect: f.create },
      ...(f.current ? [{ label: t('folders.takeOut'), icon: FolderMinus, onSelect: () => f.move('') }] : []),
    ],
  };
}

export interface BotMenu {
  name: string;
  pinned: boolean;
  /** one of its chats has a reply not seen yet */
  unread: boolean;
  /** a chat to mark unread, none of it on screen (the chat on screen reads itself at once) */
  canMarkUnread: boolean;
  /** its computer makes groups */
  groups: boolean;
  /** its folder is on this computer, to show in the file manager */
  workspace: boolean;
  /** its computer keeps folders */
  folder?: FolderMove;
  on: {
    open: Act; rename: Act; edit: Act; pin: Act; markRead: Act; markUnread: Act;
    makeGroup: Act; openWorkspace: Act; copyId: Act; remove: Act;
    /** saves its `.appubot` file (a bot on the computer on screen) */
    exportFile?: Act;
    /** moves it to another computer (a bot on the computer on screen, with another computer to go to) */
    move?: Act;
    /** makes a copy of it (a bot on the computer on screen, which makes copies) */
    duplicate?: Act;
  };
}

export function botMenuItems(b: BotMenu): MenuItems {
  const read = b.unread
    ? [{ label: t('ctx.markRead'), icon: CircleCheck, onSelect: b.on.markRead }]
    : b.canMarkUnread ? [{ label: t('ctx.markUnread'), icon: Mail, onSelect: b.on.markUnread }] : [];
  return tidy([
    { label: t('ctx.open'), icon: MessageCircle, onSelect: b.on.open },
    sep,
    { label: t('common.rename'), icon: Pencil, onSelect: b.on.rename },
    { label: t('sidebar.botSettings'), icon: Settings, onSelect: b.on.edit },
    ...(b.on.duplicate ? [{ label: t('sidebar.duplicateBot'), icon: CopyPlus, onSelect: b.on.duplicate }] : []),
    sep,
    { label: b.pinned ? t('sidebar.unpin') : t('sidebar.pin'), icon: Pin, onSelect: b.on.pin },
    ...read,
    ...(b.folder ? [folderItem(b.folder)] : []),
    sep,
    // a group starts here (the + makes bots only): this bot in it, the others picked in the editor
    ...(b.groups ? [{ label: t('sidebar.makeGroup'), icon: Users, onSelect: b.on.makeGroup }] : []),
    ...(b.workspace ? [{ label: t('sidebar.openWorkspace'), icon: FolderOpen, onSelect: b.on.openWorkspace }] : []),
    ...(b.on.exportFile ? [{ label: t('sidebar.exportBot'), icon: Download, onSelect: b.on.exportFile }] : []),
    ...(b.on.move ? [{ label: t('sidebar.moveBot'), icon: MonitorUp, onSelect: b.on.move }] : []),
    { label: t('ctx.copyBotId'), icon: Copy, onSelect: b.on.copyId },
    sep,
    { label: t('sidebar.deleteBot'), icon: Trash2, danger: true, onSelect: b.on.remove },
  ]);
}

export interface GroupMenu {
  pinned: boolean;
  /** its computer keeps a group's pin */
  pins: boolean;
  /** its computer keeps folders */
  folder?: FolderMove;
  on: { open: Act; pin: Act; edit: Act; remove: Act };
}

export function groupMenuItems(g: GroupMenu): MenuItems {
  return tidy([
    { label: t('ctx.open'), icon: MessageCircle, onSelect: g.on.open },
    sep,
    { label: t('nav.group.edit'), icon: Pencil, onSelect: g.on.edit },
    ...(g.pins ? [{ label: g.pinned ? t('sidebar.unpin') : t('sidebar.pin'), icon: Pin, onSelect: g.on.pin }] : []),
    ...(g.folder ? [folderItem(g.folder)] : []),
    sep,
    { label: t('nav.group.delete'), icon: Trash2, danger: true, onSelect: g.on.remove },
  ]);
}

export interface NewMenu {
  /** the computers a new bot may go on, as rows, when there is a choice: New bot opens them as a submenu */
  computers?: Omit<MenuItem, 'items' | 'more'>[];
  /** the computer on screen has bots and makes groups */
  groups: boolean;
  /** the computer on screen keeps folders */
  folders: boolean;
  on: { bot: Act; group: Act; folder: Act };
}

/** The sidebar's + : what it makes, a bot, a group or a folder. */
export function newMenuItems(n: NewMenu): MenuItems {
  return [
    n.computers?.length
      ? { label: t('sidebar.newBot'), onSelect: () => {}, items: n.computers }
      : { label: t('sidebar.newBot'), shortcut: commandLabel('newBot'), onSelect: n.on.bot },
    ...(n.groups ? [{ label: t('sidebar.newGroup'), onSelect: n.on.group }] : []),
    ...(n.folders ? [{ label: t('sidebar.newFolder'), onSelect: n.on.folder }] : []),
  ];
}
