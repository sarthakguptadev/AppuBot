/**
 * The chat's right-click menus, as rows (ContextMenu.tsx opens them at the pointer, the innermost surface first: a
 * link or a picture, then the message it sits in). Each offers what its hover buttons and cards already do, so a
 * right-click reaches the same actions without hunting for them.
 */
import { QUICK_REACTIONS } from '@appubot/chat-core';
import { Code, Copy, Download, ExternalLink, Eye, FolderOpen, Image, Link, Pencil, Pin, Quote, RefreshCw, Search, Settings, Smile, Trash2 } from '../../components/ui/icons';
import type { MenuItem, MenuItems } from '../../components/ui/Menu';
import { tidy } from '../../components/ui/contextMenuEvents';
import { t } from '../../lib/i18n';
import { SHOW_IN_FOLDER, shortcut } from '../../lib/platform';

type Act = () => void;
const sep = 'separator' as const;

/** a link: Open link (in the browser) and Copy link; a link that isn't web or mail only copies */
export function linkMenuItems(href: string, on: { open: Act; copy: Act }): MenuItems {
  return tidy([
    ...(/^(https?:|mailto:)/.test(href) ? [{ label: t('ctx.openLink'), icon: ExternalLink, onSelect: on.open }] : []),
    { label: t('ctx.copyLink'), icon: Link, onSelect: on.copy },
  ]);
}

/** a code block: Copy code */
export function codeMenuItems(on: { copy: Act }): MenuItems {
  return [{ label: t('ctx.copyCode'), icon: Code, onSelect: on.copy }];
}

export interface PictureMenu {
  /** it can show in the image viewer (its bytes are here) */
  view: boolean;
  /** its bytes can't be read, so there is no picture to copy (another website's, in a browser: its Copy link stays) */
  sealed?: boolean;
  /** a file: Open in its app */
  open: boolean;
  /** where it is saved: this computer's file (Show in Finder), another computer's (Download), or neither */
  save: 'reveal' | 'download' | null;
  on: { view: Act; open: Act; copy: Act; reveal: Act; download: Act };
}

/** a picture: View, Open in its app, Copy image, then Show in Finder or Download */
export function pictureMenuItems(p: PictureMenu): MenuItems {
  return tidy([
    ...(p.view ? [{ label: t('chat.media.openImage'), icon: Eye, onSelect: p.on.view }] : []),
    ...(p.open ? [{ label: t('files.viewer.openInApp'), icon: ExternalLink, onSelect: p.on.open }] : []),
    ...(p.view && !p.sealed ? [{ label: t('ctx.copyImage'), icon: Image, onSelect: p.on.copy }] : []),
    sep,
    ...(p.save === 'reveal' ? [{ label: SHOW_IN_FOLDER, icon: FolderOpen, onSelect: p.on.reveal }] : []),
    ...(p.save === 'download' ? [{ label: t('chat.media.download'), icon: Download, onSelect: p.on.download }] : []),
  ]);
}

export interface FileMenu {
  save: 'reveal' | 'download' | null;
  /** its path on this computer, to copy */
  path?: string;
  on: { open: Act; reveal: Act; download: Act; copyPath: Act };
}

/** a file: Open, Show in Finder (or Download from another computer), Copy path */
export function fileMenuItems(f: FileMenu): MenuItems {
  return tidy([
    { label: t('chat.media.open'), icon: ExternalLink, onSelect: f.on.open },
    ...(f.save === 'reveal' ? [{ label: SHOW_IN_FOLDER, icon: FolderOpen, onSelect: f.on.reveal }] : []),
    ...(f.save === 'download' ? [{ label: t('chat.media.download'), icon: Download, onSelect: f.on.download }] : []),
    ...(f.path ? [sep, { label: t('ctx.copyPath'), icon: Copy, onSelect: f.on.copyPath }] : []),
  ]);
}

export interface ReplyMenu {
  /** the reply has words to copy */
  text: boolean;
  /** text of the reply is selected: Quote puts it in the next message */
  quote: boolean;
  /** the reaction you gave it (null: none) */
  reacted: string | null;
  on: { copy: Act; copyMarkdown: Act; quote: Act; react: (emoji: string | null) => void; /** deletes it from the chat (a computer that does) */ remove?: Act };
}

/** a bot's reply: Copy reply (as text), Copy as Markdown, Quote (a selection), React ›, Delete last */
export function replyMenuItems(r: ReplyMenu): MenuItems {
  const react: MenuItem = {
    label: t('ctx.react'), icon: Smile, onSelect: () => {},
    items: [
      ...QUICK_REACTIONS.map((emoji) => ({ label: emoji, checked: r.reacted === emoji, onSelect: () => r.on.react(r.reacted === emoji ? null : emoji) })),
      ...(r.reacted ? [{ label: t('ctx.removeReaction'), onSelect: () => r.on.react(null) }] : []),
    ],
  };
  return tidy([
    ...(r.text ? [
      { label: t('chat.message.copyReply'), icon: Copy, onSelect: r.on.copy },
      { label: t('ctx.copyMarkdown'), icon: Code, onSelect: r.on.copyMarkdown },
    ] : []),
    ...(r.quote ? [{ label: t('chat.quote'), icon: Quote, onSelect: r.on.quote }] : []),
    sep,
    react,
    ...(r.on.remove ? [sep, { label: t('common.delete'), icon: Trash2, danger: true, onSelect: r.on.remove }] : []),
  ]);
}

export interface SentMenu {
  text: boolean;
  /** it didn't go: Try again sends it, Edit puts it back in the composer, Delete drops it */
  failed: boolean;
  on: { copy: Act; retry: Act; edit: Act; discard: Act; /** deletes it from the chat (one the computer has, on a computer that does) */ remove?: Act };
}

/** your own message: Copy message; one that didn't go, Try again and Edit first and Delete last (its line's own three) */
export function sentMenuItems(m: SentMenu): MenuItems {
  return tidy([
    ...(m.failed ? [
      { label: t('chat.failure.retry'), icon: RefreshCw, onSelect: m.on.retry },
      { label: t('chat.send.edit'), icon: Pencil, onSelect: m.on.edit },
      sep,
    ] : []),
    ...(m.text ? [{ label: t('chat.message.copyMessage'), icon: Copy, onSelect: m.on.copy }] : []),
    ...(m.failed ? [sep, { label: t('common.delete'), icon: Trash2, danger: true, onSelect: m.on.discard }]
      : m.on.remove ? [sep, { label: t('common.delete'), icon: Trash2, danger: true, onSelect: m.on.remove }] : []),
  ]);
}

export interface FailureMenu {
  /** the message it failed on can be sent again */
  retry: boolean;
  /** what the agent said went wrong, to copy */
  detail: boolean;
  on: { retry: Act; copy: Act };
}

/** a failed turn's card: Try again (as its button), Copy error */
export function failureMenuItems(f: FailureMenu): MenuItems {
  return tidy([
    ...(f.retry ? [{ label: t('chat.failure.retry'), icon: RefreshCw, onSelect: f.on.retry }] : []),
    ...(f.detail ? [{ label: t('ctx.copyError'), icon: Copy, onSelect: f.on.copy }] : []),
  ]);
}

export interface HeaderMenu {
  pinned: boolean;
  on: { settings: Act; rename: Act; pin: Act; find: Act; copyId: Act; /** deletes the chat on screen (one of the bot's earlier ones; its own chat stays) */ removeChat?: Act };
}

/** the chat header's bot: its panel's Bot settings, Rename and Pin, Find in chat, Copy bot ID, and over an earlier chat Delete chat */
export function headerMenuItems(h: HeaderMenu): MenuItems {
  return tidy([
    { label: t('sidebar.botSettings'), icon: Settings, onSelect: h.on.settings },
    sep,
    { label: t('common.rename'), icon: Pencil, onSelect: h.on.rename },
    { label: h.pinned ? t('sidebar.unpin') : t('sidebar.pin'), icon: Pin, onSelect: h.on.pin },
    sep,
    { label: t('nav.palette.action.find'), icon: Search, shortcut: shortcut('F'), onSelect: h.on.find },
    { label: t('ctx.copyBotId'), icon: Copy, onSelect: h.on.copyId },
    ...(h.on.removeChat ? [sep, { label: t('chat.header.deleteChat'), icon: Trash2, danger: true, onSelect: h.on.removeChat }] : []),
  ]);
}
