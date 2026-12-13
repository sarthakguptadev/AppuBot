// The prompt composer: one raised glass pill. At its left + (it attaches files, nothing else); then the editor, one
// line that grows with the draft; at its right the mic (dictation: what you say is added to the draft) and one round
// button: Send, voice mode while the box is empty, and Stop while the bot works and nothing is typed (a message sent
// then still reaches it mid-task). 43px tall on one line with 28px buttons; from a second line (or with attachments)
// the draft takes the top and the buttons drop to a row under it. Enter sends and Shift+Enter breaks the line (or
// ⌘Enter sends: Settings › Appearance). Per-chat drafts, pasted and dropped pictures and files, quotes and @mentions.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { stripCitations, type Bot, type SlashCommand, type Thread } from '@appubot/protocol';
import { ArrowUp, File, Paperclip, Plus, VoiceWave, X } from '../../components/ui/icons';
import { Icon, Menu, Popover, Tooltip, cn, contextMenu, type MenuItem } from '../../components/ui';
import { call, questionWaitingIn } from '../../lib/actions';
import { basename, mentionChoices, mentionQuery, sentBubble } from '@appubot/chat-core';
import { appearanceNow, isSendKey } from '../../lib/appearance';
import { useT } from '../../lib/i18n';
import { PLATFORM } from '../../lib/platform';
import { native } from '../../lib/native';
import { getState, pushToast, useStore } from '../../lib/store';
import { startVoice } from '../voice/useVoiceConversation';
import { DictateButton, type DictationHandle } from '../voice/Dictation';
import { useVoiceRoute } from '../voice/macVoice';
import { useRemoteComputer } from '../cloud/remoteFiles';
import { drafts, withFileLines, type PendingImage } from './attachments';
import { draftExtras, keepDraftExtras, type DraftExtras } from './drafts';
import { fitImage, isImageFile } from './imageFit';
import { ModePicker, ThreadModelPicker } from './ComposerBar';
import { ContextRing } from './ContextRing';
import { SlashMenu, filterCommands } from './SlashMenu';
import { MentionMenu, caretPoint, mentionName, type MentionItem } from './MentionMenu';
import { wantCommands } from './threadCommands';
import { QUOTE_EVENT, withQuotes, type QuoteRequest } from './QuoteSelection';
import { DROP_EVENT, type DropRequest } from './DropZone';
import { pasteAsFile } from './pasteFile';
import { glideHeight } from './heightGlide';
import { applyDraftEdit, continueList, nestList } from './listEdit';
import { EDIT_SEND_EVENT, type EditSendRequest } from './editSend';
import { tooBig } from './remoteAttachments';
import { promptHistory, recallStep, roundKind, type Recalled } from './composerLogic';

/** the composer's "/" menu of the agent's commands */
const SHOW_SLASH_MENU = false;
/**
 * The row of pickers under the pill (permission mode, model and effort, the context ring). Off since 2026-11-17: the
 * composer is one box, and those live in the side panel's Bot tab, which the chat header's bot name opens. Turning this
 * on brings the row back as it was.
 */
const COMPOSER_PICKERS = false;
const NO_COMMANDS: SlashCommand[] = [];
const NO_BOTS: Bot[] = [];
const NO_MENTIONS: MentionItem[] = [];
/** pictures a draft holds at most */
const MAX_IMAGES = 8;

export interface ComposerProps {
  thread?: Thread;
  bot?: Bot;
  draftKey: string;
  placeholder?: string;
  /** `files`: on a remote computer, the files attached (their bytes go over first: remoteAttachments.ts) */
  onSend: (text: string, images: { mimeType: string; data: string }[], files?: File[]) => Promise<boolean>;
  autoFocus?: boolean;
  /** an approval panel is docked on top of the composer */
  docked?: boolean;
  /** a group's room: + is a menu of Attach files (by path) and the caller's rows, no dictation mic, no pickers row under the pill; dropped files go in by their path, pictures with none (pasted) are left out with a word */
  plain?: boolean;
  /** with no thread (a group's room): Stop in Send's place while nothing is typed, and what it does */
  onStop?: () => void;
  /** a group's room: the voice button in Send's place while nothing is typed; what was heard is sent with this (false: it wasn't, and the words go into the box) */
  onVoiceText?: (text: string) => void | Promise<boolean>;
  /** a group's room: what sits at the right of the row under the pill (its model picker) */
  footer?: ReactNode;
  /** more rows for the + menu (a group's room: mention a member), given a way to put text into the draft */
  addItems?: (insert: (text: string) => void) => MenuItem[];
  /** who "@" offers in a group's room: its members (and @everyone when there are several); a bot's chat offers the user's other bots */
  mentionable?: readonly Bot[];
}

/** the keys that send, as Send's tooltip shows them ("↵", "⌘↵", "Ctrl+↵"), or for aria-keyshortcuts */
function sendKeys(aria = false): string {
  if (appearanceNow().sendKey !== 'mod-enter') return aria ? 'Enter' : '↵';
  const mac = PLATFORM === 'darwin';
  if (aria) return mac ? 'Meta+Enter' : 'Control+Enter';
  return mac ? '⌘↵' : 'Ctrl+↵';
}

/** what a file is called on its tile: "PDF", "DOCX" (its extension), else nothing */
const extOf = (name: string): string => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase() ?? '';

/** A file's tile with no picture of its own: its icon, its extension and its name. */
function FileFace({ name }: { name: string }) {
  const ext = extOf(name);
  return (
    <span className="flex size-full flex-col items-center justify-center gap-0.5 px-1 text-center">
      <Icon icon={File} size={18} className="text-muted" />
      {ext ? <span className="text-[9.5px] font-semibold tracking-wide text-fg-2">{ext}</span> : null}
      <span className="line-clamp-1 max-w-full text-[10px] leading-tight break-all text-muted">{name}</span>
    </span>
  );
}

/** A picture or a clip filling its tile, with the file's name along its foot (a picture doesn't say what the file is called). */
function NamedPreview({ src, name, video = false }: { src: string; name: string; video?: boolean }) {
  const fill = 'size-full object-cover';
  return (
    <>
      {video ? <video className={fill} src={src} muted playsInline preload="metadata" /> : <img className={fill} src={src} alt="" />}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 to-transparent px-1.5 pt-3 pb-1 text-[9.5px] leading-none text-white">{name}</span>
    </>
  );
}

/** The system's own thumbnail of a file on this Mac (Quick Look on macOS, the shell on Windows), null until it comes (or if none). */
function useThumbnail(path: string): string | null {
  const [thumb, setThumb] = useState<{ path: string; src: string | null }>({ path, src: null });
  useEffect(() => {
    let current = true;
    native().fileThumbnail?.(path).then((src) => { if (current) setThumb({ path, src }); }).catch(() => undefined);
    return () => { current = false; };
  }, [path]);
  return thumb.path === path ? thumb.src : null;
}

/** A file attached by path on this Mac: its thumbnail (a PDF's first page, a picture, a clip's frame), else its icon and extension. */
function PathPreview({ path }: { path: string }) {
  const thumb = useThumbnail(path);
  const name = basename(path);
  return thumb ? <NamedPreview src={thumb} name={name} /> : <FileFace name={name} />;
}

/** A blob URL for `file` while it is on screen (`on`), let go after. */
function useObjectUrl(file: Blob, on: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return undefined;
    const made = URL.createObjectURL(file);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [file, on]);
  return url;
}

/** A file on its way to a remote computer (its bytes are here): a picture or a clip shows itself, the rest its icon. */
function BlobPreview({ file }: { file: globalThis.File }) {
  const video = file.type.startsWith('video/');
  const url = useObjectUrl(file, video || file.type.startsWith('image/'));
  return url ? <NamedPreview src={url} name={file.name} video={video} /> : <FileFace name={file.name} />;
}

/** A text file attached here (a long paste goes in as one): a click shows what's in it, read the first time. */
function TextPreview({ file }: { file: globalThis.File }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || text !== null) return undefined;
    let current = true;
    file.text().then((read) => current && setText(read), () => current && setText(''));
    return () => { current = false; };
  }, [open, file, text]);
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="block size-full cursor-pointer focus-visible:outline-none"
        aria-label={t('chat.composer.showText', { name: file.name })}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <FileFace name={file.name} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side="top" label={file.name} className="w-[420px] max-w-[calc(100vw-32px)] rounded-card">
        <pre className="selectable max-h-[50vh] overflow-auto p-3.5 font-mono text-note leading-[1.55] break-words whitespace-pre-wrap text-fg-2">{text ?? ''}</pre>
      </Popover>
    </>
  );
}

/** An attachment's 64px tile in the draft, with ✕ in its corner (and Remove on right-click). */
function Tile({ onRemove, label, children }: { onRemove: () => void; label: string; children: ReactNode }) {
  const t = useT();
  const menu = contextMenu([{ label: t('ctx.remove'), icon: X, onSelect: onRemove }]);
  return (
    <div title={label} onContextMenu={menu} className="group/tile relative size-16 shrink-0 overflow-hidden rounded-card border border-border-subtle bg-surface-2">
      {children}
      <button
        type="button"
        className="ab-pill absolute top-1 end-1 flex size-5 items-center justify-center rounded-md bg-[color:var(--ab-popover)] text-muted shadow-sm hover:text-fg"
        aria-label={t('chat.composer.remove', { name: label })}
        onClick={onRemove}
      >
        <Icon icon={X} size={11} />
      </button>
    </div>
  );
}

/**
 * The prominent round button (send, voice mode, stop) wherever a box has one: a circle that gives under the pointer
 * and springs back, the ink colour where nothing sets a fill, faint while there is nothing to send. `chat-send` /
 * `chat-round` are the Messages theme's hooks (themes/messages.css), which draws the composer as floating pieces:
 * send and stop a larger solid circle, the voice button and + round glass, the field a pill of its own.
 */
export const SEND = cn(
  'chat-send ab-press ab-pill squircle flex shrink-0 items-center justify-center rounded-control bg-fg text-[color:var(--ab-inverse)]',
  'focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-bg),0_0_0_4px_var(--ab-ring)] disabled:opacity-20',
);

/** the round button at the composer's size: 28px, a touch darker under the pointer */
const ROUND = cn(SEND, 'size-7 ab-round-in transition-[filter] duration-100 hover:brightness-90');

/** + at the pill's left: a 28px glass circle, darker while hovered or open */
const ADD = 'chat-round ab-edge ab-press ab-pill squircle flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg/80 hover:bg-surface-3 hover:text-fg focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)] aria-expanded:bg-surface-3 aria-expanded:text-fg';

/** Stop's square */
const stopGlyph = <span aria-hidden className="block size-2.5 rounded-[2px] bg-current" />;

/**
 * The composer's round button in one of its looks. It takes the bot's colour (your bubbles' fill and white ink: chat-core
 * `sentBubble`, the owner's call 2026-11-27); `glass` marks the voice looks for the Messages theme.
 */
function RoundButton({ label, keys, ariaKeys, disabled, glass = false, paint, onClick, children }: {
  label: string; keys?: string; ariaKeys?: string; disabled?: boolean; glass?: boolean; paint?: CSSProperties; onClick: () => void; children: ReactNode;
}) {
  return (
    <Tooltip label={label} keys={keys} side="top">
      <button type="button" aria-label={label} aria-keyshortcuts={ariaKeys} disabled={disabled} onClick={onClick} className={glass ? cn(ROUND, 'chat-round') : ROUND} style={paint}>
        {children}
      </button>
    </Tooltip>
  );
}

/** The browser engine's file dialog: it hands the files' bytes, which a remote computer needs. */
function pickBrowserFiles(onFiles: (files: globalThis.File[]) => void): void {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true });
  input.addEventListener('change', () => {
    const picked = [...(input.files ?? [])];
    if (picked.length) onFiles(picked);
  });
  input.click();
}

/**
 * The pill's +: it attaches files and nothing else, so a press opens the file dialog at once. Voice mode and dictation
 * are the buttons at the pill's other end; Teach is in the bot's menu, the Skills tab and the palette. Only a group's
 * room, which has rows of its own (mention a member), gets a menu. A memo of its own: the composer draws again on every
 * key typed, and this doesn't change with the text.
 */
const AddButton = memo(function AddButton({ files = true, extra = [], onFiles, onBlobs, focus }: {
  onFiles: (paths: string[]) => void;
  /** off where the files couldn't go: a group's room on a remote computer */
  files?: boolean;
  /** a group's room: rows of the caller's own, which make + a menu */
  extra?: MenuItem[];
  /** on a remote computer: the files themselves, picked by the browser engine's own dialog (a path here means nothing there) */
  onBlobs?: (files: globalThis.File[]) => void;
  focus: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT();
  const pick = async () => {
    if (onBlobs) return pickBrowserFiles(onBlobs);
    const paths = await native().pickFiles({ multiple: true });
    if (paths.length) onFiles(paths);
    focus.current?.focus();
  };
  const plus = <Icon icon={Plus} size={16} strokeWidth={2} />;
  if (extra.length) {
    const attachRows: (MenuItem | 'separator')[] = files ? [{ label: t('chat.composer.attachFiles'), icon: Paperclip, onSelect: () => void pick() }, 'separator'] : [];
    return (
      <Menu
        align="start"
        className="min-w-[210px]"
        items={[...attachRows, ...extra]}
        trigger={(p) => <button {...p} type="button" aria-label={t('composer.add')} className={ADD}>{plus}</button>}
      />
    );
  }
  if (!files) return null;
  return (
    <Tooltip label={t('composer.attach')} side="top">
      <button type="button" aria-label={t('composer.attach')} onClick={() => void pick()} className={ADD}>{plus}</button>
    </Tooltip>
  );
});

/** Quotes picked from the bot's replies, over the draft, each with ✕. */
function QuoteList({ quotes, onRemove }: { quotes: readonly string[]; onRemove: (quote: string) => void }) {
  const t = useT();
  if (!quotes.length) return null;
  return (
    <div className="mt-1 mb-2 flex flex-col gap-1.5">
      {quotes.map((quote) => (
        <div key={quote} className="group/quote flex items-start gap-1.5 rounded-control-lg bg-surface-2 py-1.5 ps-3 pe-1.5">
          <p className="line-clamp-2 min-w-0 flex-1 py-px text-ui leading-snug text-muted">{quote}</p>
          <button
            type="button"
            className="-my-px flex size-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-fg/8 hover:text-fg active:bg-fg/12 focus-visible:outline-none focus-visible:shadow-[0_0_0_2px_var(--ab-ring)]"
            aria-label={t('chat.composer.removeQuote')}
            onClick={() => onRemove(quote)}
          >
            <Icon icon={X} size={11} />
          </button>
        </div>
      ))}
    </div>
  );
}

/** The draft's attachments as tiles: pictures, files by path on this Mac, and files carried to a remote computer. */
function AttachmentTiles({ images, paths, files, onRemoveImage, onRemovePath, onRemoveFile }: {
  images: readonly PendingImage[]; paths: readonly string[]; files: readonly globalThis.File[];
  onRemoveImage: (id: string) => void; onRemovePath: (path: string) => void; onRemoveFile: (file: globalThis.File) => void;
}) {
  const t = useT();
  if (!images.length && !paths.length && !files.length) return null;
  return (
    <div className="mt-1 mb-2 flex flex-wrap gap-2">
      {images.map((im, i) => (
        <Tile key={im.id} label={t('chat.composer.picture', { n: i + 1 })} onRemove={() => onRemoveImage(im.id)}>
          <img src={im.preview} alt="" className="size-full object-cover" />
        </Tile>
      ))}
      {paths.map((path) => <Tile key={path} label={basename(path)} onRemove={() => onRemovePath(path)}><PathPreview path={path} /></Tile>)}
      {files.map((file, i) => (
        <Tile key={`${i}:${file.name}`} label={file.name} onRemove={() => onRemoveFile(file)}>
          {file.type.startsWith('text/') ? <TextPreview file={file} /> : <BlobPreview file={file} />}
        </Tile>
      ))}
    </div>
  );
}

/** the round button's fill and ink in the bot's colour (none without a bot: the ink circle) */
function roundPaint(bot: Bot | undefined): CSSProperties | undefined {
  if (!bot) return undefined;
  const { fill, ink } = sentBubble(bot.color);
  return { backgroundColor: fill, color: ink };
}

export function Composer({ thread, bot, draftKey, placeholder, onSend, autoFocus = true, docked, plain = false, onStop, addItems, onVoiceText, footer, mentionable }: ComposerProps) {
  const t = useT();
  const [text, setText] = useState(() => drafts.get(draftKey) ?? '');
  const [images, setImages] = useState<PendingImage[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  /** on a remote computer (your AppuBot computer, a team's): the files themselves, since a path here means nothing there */
  const [files, setFiles] = useState<File[]>([]);
  const remote = !!useRemoteComputer();
  const [quotes, setQuotes] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [active, setActive] = useState(0);
  const [dragging, setDragging] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  /** ↑ recall: the sent prompt in the box while it is unedited (composerLogic.ts `recallStep`) */
  const recall = useRef<Recalled | null>(null);
  const running = thread?.status === 'running' || thread?.status === 'waiting';
  // a question waiting on an answer in this chat: what's typed answers it (lib/actions.ts `sendMessage`), so the box says so
  const asking = useStore((s) => !!thread && !!questionWaitingIn(s.convo[thread.id]));
  // speech runs on this computer where its models can (a server that predates voice offers none); with an AppuBot
  // computer on screen (no speech models there, plan §4.2) this Mac's own model hears instead (voice/voiceRoute.ts)
  const voice = useVoiceRoute().hear !== null;
  /** the mic is dictating (or writing down what it heard): voice mode would take the microphone from it */
  const [dictating, setDictating] = useState(false);

  // a chat's pictures, files and quotes wait for it while another chat is open, as its words do (drafts.ts)
  const extras = useRef<DraftExtras>({ images, paths, files, quotes });
  extras.current = { images, paths, files, quotes };
  const typedNow = useRef(text);
  typedNow.current = text;
  const dictation = useRef<DictationHandle | null>(null);
  useEffect(() => {
    const kept = draftExtras(draftKey);
    setText(drafts.get(draftKey) ?? ''); setImages(kept?.images ?? []); setPaths(kept?.paths ?? []); setFiles(kept?.files ?? []); setQuotes(kept?.quotes ?? []);
    recall.current = null;
    if (autoFocus) ta.current?.focus();
    return () => keepDraftExtras(draftKey, extras.current);
  }, [draftKey, autoFocus]);
  // "Quote" on text selected in one of this chat's replies (QuoteSelection)
  useEffect(() => {
    const onQuote = (e: Event) => {
      const q = (e as CustomEvent<QuoteRequest>).detail;
      const quote = stripCitations(q.text).trim();
      if (q.threadId !== thread?.id || !quote) return;
      setQuotes((cur) => (cur.includes(quote) ? cur : [...cur, quote]));
      ta.current?.focus();
    };
    window.addEventListener(QUOTE_EVENT, onQuote);
    return () => window.removeEventListener(QUOTE_EVENT, onQuote);
  }, [thread?.id]);
  // files dropped on the chat around it (DropZone)
  const addDropped = useRef<(files: globalThis.File[]) => void>(() => undefined);
  useEffect(() => {
    const onDrop = (e: Event) => {
      const d = (e as CustomEvent<DropRequest>).detail;
      if (d.draftKey === draftKey) { addDropped.current(d.files); ta.current?.focus(); }
    };
    window.addEventListener(DROP_EVENT, onDrop);
    return () => window.removeEventListener(DROP_EVENT, onDrop);
  }, [draftKey]);
  useEffect(() => { drafts.set(draftKey, text); }, [draftKey, text]);

  // the "/" menu of the agent's commands is off (owner's call, 2026-11-07): a "/" is just text, and a typed command
  // still reaches the agent as it is; the context ring's Compact sends /compact itself
  const slash = SHOW_SLASH_MENU && text.startsWith('/');
  // a cloud thread comes without its commands: asked for once "/" is typed
  useEffect(() => { if (slash) wantCommands(thread?.id); }, [slash, thread?.id]);
  const commands = slash ? filterCommands(thread?.commands ?? [], text) : NO_COMMANDS;
  useEffect(() => setActive(0), [commands.length]);

  // "@" opens a menu at the caret: in a bot's chat the user's other bots, to hand one the message (chat-core
  // handoff.ts); in a group's room its members and everyone. Esc closes it for the @ it was open for
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const bots = useStore((s) => s.bots);
  const candidates = useMemo(() => mentionable ?? (plain || !bot ? NO_BOTS : bots.filter((b) => b.id !== bot.id)), [mentionable, plain, bot, bots]);
  const everyone = !!mentionable && mentionable.length > 1;
  const at = candidates.length && !slash ? mentionQuery(text, caret) : null;
  const mentions = useMemo((): MentionItem[] => {
    if (!at || at.start === dismissed) return NO_MENTIONS;
    const q = at.query.toLowerCase();
    return [
      ...mentionChoices(candidates, at.query).map((b): MentionItem => ({ kind: 'bot', bot: b })),
      ...(everyone && ('everyone'.startsWith(q) || 'all'.startsWith(q)) ? [{ kind: 'everyone' } as const] : []),
    ];
  }, [at?.start, at?.query, dismissed, candidates, everyone]);
  const [mentionActive, setMentionActive] = useState(0);
  useEffect(() => setMentionActive(0), [mentions.length, at?.query]);
  /** where the menu floats: over the @ itself, from the composer's left and bottom */
  const box = useRef<HTMLDivElement>(null);
  /**
   * the draft runs past one line (or carries attachments or quotes): the buttons drop to a row under it. It stays
   * that way until the draft is emptied, so deleting a few words never flips it back and forth at the wrap edge.
   */
  const [tall, setTall] = useState(false);
  const [menuAt, setMenuAt] = useState({ left: 0, bottom: 0 });
  const open = mentions.length > 0;
  useLayoutEffect(() => {
    const el = ta.current;
    const wrap = box.current;
    if (!open || !at || !el || !wrap) return;
    const p = caretPoint(el, at.start);
    const w = wrap.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setMenuAt({ left: Math.max(0, Math.min(r.left - w.left + p.left - 10, w.width - 210)), bottom: w.bottom - (r.top + p.top) + 6 });
  }, [open, at?.start, text]);

  const attached = images.length + paths.length + files.length + quotes.length;
  useLayoutEffect(() => {
    const field = ta.current;
    if (!field) return;
    const forced = attached > 0 || text.includes('\n');
    if (tall) {
      if (!text && !forced) setTall(false);
      return;
    }
    // past a line and a half of the field's own line height: the draft has wrapped
    const wrapped = !!text && field.scrollHeight > 1.5 * parseFloat(getComputedStyle(field).lineHeight);
    if (forced || wrapped) setTall(true);
  }, [text, attached, tall]);

  const pill = useRef<HTMLDivElement>(null);
  /** the pill's height when it last settled (a window resize changes it too) */
  const settled = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = pill.current;
    if (el) settled.current = glideHeight(el, settled.current);
  }, [text, tall, images.length, paths.length, files.length, quotes.length, docked]);
  useEffect(() => {
    const el = pill.current;
    if (!el) return;
    const watch = new ResizeObserver(() => { if (!el.style.height) settled.current = el.getBoundingClientRect().height; });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const hasDraft = attached > 0 || text.trim().length > 0;
  // the bot working doesn't hold a message back: it goes into the turn (Claude Code) or right after it
  const canSend = hasDraft;
  const paint = roundPaint(bot);
  const round = roundKind({
    hasDraft, sending, dictating, canHear: voice, hasBot: !!bot, roomStop: !!onStop, roomSpeaks: !!onVoiceText,
    botBusy: running && !!thread && !thread.id.startsWith('local:'),
  });

  // the message shows in the chat at once and goes in the background (lib/outbox.ts): the box is free again now, and
  // only a send that couldn't even be queued puts the draft back (if nothing new was typed meanwhile)
  const send = async () => {
    // what's being dictated goes with this message, not into the box after it has emptied
    const saying = dictation.current?.take() ?? null;
    if (!canSend && !saying) return;
    let said = '';
    if (saying) {
      setSending(true);
      said = await saying;
      if (!mounted.current) return;
    }
    const typed = typedNow.current;
    const words = said ? `${typed}${typed && !/\s$/.test(typed) ? ' ' : ''}${said}` : typed;
    const draft = { text: words, ...extras.current };
    if (!draft.text.trim() && !draft.images.length && !draft.paths.length && !draft.files.length && !draft.quotes.length) { setSending(false); return; }
    setText(''); setImages([]); setPaths([]); setFiles([]); setQuotes([]); drafts.delete(draftKey); recall.current = null;
    ta.current?.focus();
    setSending(true);
    const ok = await onSend(withFileLines(withQuotes(draft.quotes, draft.text), draft.paths), draft.images.map(({ mimeType, data }) => ({ mimeType, data })), draft.files)
      .catch(() => false);
    if (mounted.current) setSending(false);
    if (ok) return;
    if (!mounted.current) { if (!drafts.get(draftKey)) drafts.set(draftKey, draft.text); return; }
    setText((cur) => (cur ? cur : draft.text));
    setImages((cur) => (cur.length ? cur : draft.images));
    setPaths((cur) => (cur.length ? cur : draft.paths));
    setFiles((cur) => (cur.length ? cur : draft.files));
    setQuotes((cur) => (cur.length ? cur : draft.quotes));
  };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // "Edit" on a message that wasn't sent: its words come back here (UserMessage's SendState)
  useEffect(() => {
    const onEdit = (e: Event) => {
      const d = (e as CustomEvent<EditSendRequest>).detail;
      if (d.threadId !== thread?.id) return;
      setText((cur) => (cur.trim() ? `${cur}\n\n${d.text}` : d.text));
      if (d.images.length) setImages((cur) => [...cur, ...d.images.map((im, i) => ({ ...im, id: `edit-${Date.now()}-${i}`, preview: `data:${im.mimeType};base64,${im.data}` }))].slice(0, MAX_IMAGES));
      if (d.files.length) setFiles((cur) => [...cur, ...d.files]);
      ta.current?.focus();
    };
    window.addEventListener(EDIT_SEND_EVENT, onEdit);
    return () => window.removeEventListener(EDIT_SEND_EVENT, onEdit);
  }, [thread?.id]);

  /** put text at the end of the draft (a space before it when needed) and keep typing */
  const insert = useCallback((s: string) => {
    setText((cur) => `${cur}${cur && !/\s$/.test(cur) ? ' ' : ''}${s}`);
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } });
  }, []);
  const plainItems = useMemo(() => addItems?.(insert) ?? [], [addItems, insert]);
  const pick = useCallback((c: SlashCommand) => { setText(`/${c.name} `); ta.current?.focus(); }, []);
  /** the @ being typed becomes "@Name ", the caret after it */
  const pickBot = (it: MentionItem) => {
    if (!at) return;
    const head = `${text.slice(0, at.start)}@${mentionName(it)} `;
    setText(head + text.slice(caret).replace(/^[^\s@]*\s*/, ''));
    setCaret(head.length);
    requestAnimationFrame(() => { const el = ta.current; if (el) { el.focus(); el.setSelectionRange(head.length, head.length); } });
  };
  const attachFiles = useCallback((picked: string[]) => { setPaths((cur) => Array.from(new Set([...cur, ...picked]))); }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // mid-word in an input method: Windows ones say so only by keyCode 229, so Enter never sends half a word
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (mentions.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMentionActive((a) => (a + 1) % mentions.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setMentionActive((a) => (a - 1 + mentions.length) % mentions.length); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) { e.preventDefault(); const b = mentions[mentionActive]; if (b) pickBot(b); return; }
      if (e.key === 'Escape') { e.preventDefault(); setDismissed(at?.start ?? null); return; }
    }
    if (commands.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % commands.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + commands.length) % commands.length); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && text.trim() !== `/${commands[active]?.name}`)) {
        e.preventDefault(); const c = commands[active]; if (c) pick(c); return;
      }
      if (e.key === 'Escape') { e.preventDefault(); setText(text + ' '); return; }
    }
    // ⌘↵ in an empty box with an approval docked on it is the approval's (Allow once), not an empty send
    if (isSendKey(e)) { if (!canSend && docked && (e.metaKey || e.ctrlKey)) return; e.preventDefault(); void send(); return; }
    // a list: a new line starts its next item, Tab and Shift+Tab nest the items selected
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const el = e.currentTarget;
      const edit = e.key === 'Enter' ? continueList(el.value, el.selectionStart, el.selectionEnd) : nestList(el.value, el.selectionStart, el.selectionEnd, e.shiftKey);
      if (edit) { e.preventDefault(); applyDraftEdit(el, edit); setCaret(edit.selStart); return; }
    }
    // ↑ and ↓ walk through what you sent (only with no pictures or files in the draft)
    const plainArrow = (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !(e.shiftKey || e.altKey || e.metaKey || e.ctrlKey);
    if (plainArrow && !images.length && !paths.length && !files.length) {
      const field = e.currentTarget;
      const step = recallStep(e.key as 'ArrowUp' | 'ArrowDown', { text, selStart: field.selectionStart, selEnd: field.selectionEnd }, recall.current, () => promptHistory(thread ? getState().convo[thread.id] : undefined));
      if (!step) return;
      e.preventDefault();
      recall.current = step.recalled;
      setText(step.text);
      requestAnimationFrame(() => ta.current?.setSelectionRange(step.text.length, step.text.length));
    }
  };

  /** Files to carry over to a remote computer (the size check happens here, so a file too big is refused at once). */
  const keepFiles = useCallback((picked: globalThis.File[]) => {
    const big = tooBig(picked);
    if (big) pushToast({ title: t('chat.composer.tooBig', { name: big.name }), body: t('chat.composer.tooBigBody'), level: 'error' });
    const ok = picked.filter((f) => f !== big);
    if (ok.length) setFiles((cur) => [...cur, ...ok]);
  }, []);

  /**
   * Dropped or pasted files: pictures go in as images, any other file (a song, a PDF…) is attached by its path, or, on
   * a remote computer, as the file itself.
   */
  const addFiles = async (files: globalThis.File[]) => {
    // a room's messages are words: a file goes in as its path (as + does), and one with no path here (a pasted
    // picture, or any file on a remote computer) can't go at all
    if (plain) {
      const found = remote ? [] : files.map((f) => native().pathForFile(f)).filter(Boolean);
      if (found.length) setPaths((cur) => Array.from(new Set([...cur, ...found])));
      if (found.length < files.length) pushToast(remote ? { title: t('groups.composer.noFiles'), level: 'info' } : { title: t('chat.composer.usePlus'), body: t('chat.composer.usePlusBody'), level: 'info' });
      return;
    }
    const imgs = files.filter(isImageFile);
    const others = files.filter((f) => !isImageFile(f));
    if (remote) keepFiles(others);
    else {
      const found = others.map((f) => native().pathForFile(f)).filter(Boolean);
      if (found.length) setPaths((cur) => Array.from(new Set([...cur, ...found])));
      if (found.length < others.length) pushToast({ title: t('chat.composer.usePlus'), body: t('chat.composer.usePlusBody'), level: 'info' });
    }
    // pictures too big for the agent are shrunk, HEIC converted; one by one, so big photos aren't all decoded at once
    const failed: globalThis.File[] = [];
    for (const f of imgs) {
      const img = await fitImage(f).catch(() => null);
      if (img) setImages((cur) => [...cur, img].slice(0, MAX_IMAGES));
      else failed.push(f);
    }
    if (!failed.length) return;
    // what can't go in as an image still reaches the bot as a file
    if (remote) { keepFiles(failed); pushToast({ title: t('chat.composer.asFile'), body: t('chat.composer.asFileBody'), level: 'info' }); return; }
    const asFiles = failed.map((f) => native().pathForFile(f)).filter(Boolean);
    if (asFiles.length) setPaths((cur) => Array.from(new Set([...cur, ...asFiles])));
    if (asFiles.length === failed.length) pushToast({ title: t('chat.composer.asFile'), body: t('chat.composer.asFileBody'), level: 'info' });
    else pushToast({ title: t('chat.composer.imageFailed'), body: t('chat.composer.imageFailedBody'), level: 'error' });
  };

  addDropped.current = (picked) => { void addFiles(picked); };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length) { e.preventDefault(); void addFiles(files); return; }
    // a long paste goes in as a text file, the draft keeps what you typed
    const long = plain ? null : pasteAsFile(e.clipboardData.getData('text/plain'), t('chat.composer.pasted'));
    if (long) { e.preventDefault(); setFiles((cur) => [...cur, long]); }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault(); setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length) void addFiles(files);
  };

  const removeImage = useCallback((id: string) => setImages((c) => c.filter((x) => x.id !== id)), []);
  const removePath = useCallback((path: string) => setPaths((c) => c.filter((x) => x !== path)), []);
  const removeFile = useCallback((file: globalThis.File) => setFiles((c) => c.filter((x) => x !== file)), []);
  const removeQuote = useCallback((quote: string) => setQuotes((c) => c.filter((x) => x !== quote)), []);
  const stop = () => { if (thread) void call('chat.cancel', { threadId: thread.id }, { errorTitle: t('composer.stopFailed') }); };
  const roomHeard = (heard: string) => void Promise.resolve(onVoiceText?.(heard)).then((ok) => { if (ok === false && mounted.current) insert(heard); });

  let roundButton: ReactNode = null;
  switch (round) {
    case 'room-stop':
      roundButton = <RoundButton label={t('composer.stop')} paint={paint} onClick={() => onStop?.()}>{stopGlyph}</RoundButton>;
      break;
    case 'stop':
      roundButton = <RoundButton label={t('composer.stop')} paint={paint} onClick={stop}>{stopGlyph}</RoundButton>;
      break;
    case 'speak':
      roundButton = <DictateButton round onText={roomHeard} className={cn(ROUND, 'chat-round')} style={paint} />;
      break;
    case 'voice':
      roundButton = bot ? <RoundButton glass label={t('composer.voice')} paint={paint} onClick={() => startVoice(bot.id, thread?.id ?? null)}><Icon icon={VoiceWave} size={16} /></RoundButton> : null;
      break;
    case 'send':
      roundButton = (
        <RoundButton label={t('composer.send')} keys={sendKeys()} ariaKeys={sendKeys(true)} disabled={!canSend} paint={paint} onClick={() => void send()}>
          <Icon icon={ArrowUp} size={15} />
        </RoundButton>
      );
      break;
    default:
      // dictating into an empty box: its ✓ Done is the round button for now
      break;
  }

  // under the pill: nothing in a bot's chat since 2026-11-17 (COMPOSER_PICKERS): the permission mode, the model with
  // its effort and the context ring live in the side panel's Bot tab (features/bots/BotPanel.tsx). A group's room
  // keeps its own model picker here (`footer`). With the row on, in a narrow chat, the mode's label truncates first
  // and the model picker drops its profile's name, its context size, then its effort, so the model's name stays.
  let underPill: ReactNode = null;
  if (plain) underPill = footer ? <div className="@container mt-1 flex items-center justify-end gap-2 pe-1">{footer}</div> : null;
  else if (COMPOSER_PICKERS) {
    underPill = (
      <div className="@container mt-1 flex items-center justify-between gap-2 pe-1 ps-0">
        <div className="flex min-w-0 items-center"><ModePicker thread={thread} /></div>
        <div className="flex max-w-[75%] min-w-0 shrink-0 items-center justify-end gap-1">
          <ThreadModelPicker thread={thread} />
          <ContextRing thread={thread} bot={bot} />
        </div>
      </div>
    );
  }

  const pillLook = cn(
    'chat-composer chat-composer-surface squircle relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-2 rounded-card p-[6.5px] transition-[height,border-radius,border-color] duration-300 ease-rare motion-reduce:duration-[120ms]',
    dragging && 'border-accent',
    docked && 'rounded-t-md border-t-transparent',
  );
  return (
    <div onDrop={onDrop} onDragLeave={() => setDragging(false)} onDragOver={(e) => { e.preventDefault(); setDragging(true); }}>
      <div className="relative" ref={box}>
        <SlashMenu items={commands} active={active} onPick={pick} onHover={setActive} />
        <MentionMenu items={mentions} active={mentionActive} at={menuAt} onPick={pickBot} onHover={setMentionActive} />
        {/* the pill's three grid areas (index.css .chat-composer): add | field | actions; once tall the field takes a row of its own */}
        <div ref={pill} className={pillLook} data-tall={tall ? '' : undefined} data-dragging={dragging ? '' : undefined}>
          <div className="flex [grid-area:add]">
            {/* a group's room: files by path on this Mac (the bots read them there), and the caller's rows */}
            {plain
              ? <AddButton files={!remote} extra={plainItems} onFiles={attachFiles} focus={ta} />
              : <AddButton onFiles={attachFiles} onBlobs={remote ? keepFiles : undefined} focus={ta} />}
          </div>
          <div className={cn('chat-composer-field min-w-0 py-[3.5px] [grid-area:field]', plain && 'ps-2.5')}>
            <QuoteList quotes={quotes} onRemove={removeQuote} />
            <AttachmentTiles images={images} paths={paths} files={files} onRemoveImage={removeImage} onRemovePath={removePath} onRemoveFile={removeFile} />
            <textarea
              ref={ta}
              data-composer
              dir="auto"
              rows={1}
              value={text}
              aria-label={placeholder ?? t('composer.message', { name: bot?.name ?? 'Appu' })}
              placeholder={placeholder ?? (asking ? t('composer.answer') : t(running ? 'composer.tellMore' : 'composer.message', { name: bot?.name ?? 'Appu' }))}
              className="block max-h-56 min-h-[1lh] w-full resize-none bg-transparent text-copy leading-[1.5] text-fg outline-none [field-sizing:content] placeholder:text-muted placeholder:opacity-100"
              onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />
          </div>
          <div className="flex shrink-0 items-end justify-end gap-1 [grid-area:actions]">
            {/* talk to type: what you say goes into the draft (a group's room has its own speak-and-send button instead) */}
            {voice && !onVoiceText ? <DictateButton onText={insert} onActive={setDictating} handle={dictation} /> : null}
            {roundButton}
          </div>
        </div>
      </div>
      {underPill}
    </div>
  );
}
