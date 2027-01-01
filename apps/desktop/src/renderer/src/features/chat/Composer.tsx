import { useBotFill } from '../../lib/botFill';
import { useT } from '../../lib/i18n';
// Prompt composer: a raised glass pill with
// + at the left (it attaches files, nothing else), the editor (one line, growing with the draft) and at the right the
// mic (dictation: what you say is added to the draft) and the round button: send, voice mode while the draft is empty
// and, while the bot works, Stop until something is typed (a message sent then still reaches it mid-task). The row of
// pickers under it is off (COMPOSER_PICKERS). 43px tall on one line with 28px buttons; from a second line (or with
// attachments) the draft takes the top and the buttons drop to a row under it, in the frame it wraps. Enter sends, Shift+Enter breaks the line (or ⌘Enter sends: Settings › Appearance);
// slash commands, per-chat drafts, pasted/dropped images and files, and attached files carry over.
// Adapted from Synara and Akeru Bot (MIT; see THIRD_PARTY_NOTICES.md).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { stripCitations, type Bot, type SlashCommand, type Thread } from '@appubot/protocol';
import { ArrowUp, AudioLines, File, GraduationCap, Paperclip, Plus, Stop, X } from '../../components/ui/icons';
import { Icon, Menu, Tooltip, cn, contextMenu, type MenuItem } from '../../components/ui';
import { call, questionWaitingIn } from '../../lib/actions';
import { basename, mentionChoices, mentionQuery } from '@appubot/chat-core';
import { appearanceNow, isSendKey } from '../../lib/appearance';
import { PLATFORM, TEACH } from '../../lib/platform';
import { useCloudLacks } from '../cloud/useCloudLacks';
import { native } from '../../lib/native';
import { getState, pushToast, ui, useStore } from '../../lib/store';
import { startVoice } from '../voice/useVoiceConversation';
import { DictateButton, type DictationHandle } from '../voice/Dictation';
import { useVoiceRoute } from '../voice/macVoice';
import { drafts, pickBrowserFiles, withFileLines, type PendingImage } from './attachments';
import { DRAFT_EVENT, draftExtras, keepDraftExtras, type DraftExtras } from './drafts';
import { fitImage, isImageFile } from './imageFit';
import { prepareUploads } from '../../lib/gateway';
import { ModePicker, ThreadModelPicker } from './ComposerBar';
import { ContextRing } from './ContextRing';
import { SlashMenu, filterCommands } from './SlashMenu';
import { MentionMenu, caretPoint, mentionName, type MentionItem } from './MentionMenu';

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
import { wantCommands } from './threadCommands';
import { useRemoteComputer } from '../cloud/remoteFiles';
import { QUOTE_EVENT, withQuotes, type QuoteRequest } from './QuoteSelection';
import { DROP_EVENT, takeFiles, type DropRequest } from './DropZone';
import { pasteAsFile } from './pasteFile';
import { glideHeight } from './heightGlide';
import { Popover } from '../../components/ui';
import { applyDraftEdit, continueList, nestList } from './listEdit';
import { EDIT_SEND_EVENT, type EditSendRequest } from './editSend';
import { tooBig } from './remoteAttachments';
import { cloudWords } from '../cloud/cloudWords';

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
  /** a group's room on a remote computer that takes files there: they go as in a bot's chat */
  takesFiles?: boolean;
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

/** What you sent in this thread, newest first (the text you typed; repeats once): ↑ in an empty box walks back through it. */
function sentPrompts(threadId: string | undefined): string[] {
  const c = threadId ? getState().convo[threadId] : undefined;
  if (!c) return [];
  const out: string[] = [];
  for (let i = c.ids.length - 1; i >= 0; i--) {
    const m = c.byId[c.ids[i]!];
    if (m?.role !== 'user') continue;
    const text = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
    if (text && out[out.length - 1] !== text) out.push(text);
  }
  return out;
}

/** Quotes picked from the bot's replies, then what you typed: Markdown quotes, so the bot sees exactly what you meant. */
/** the keys that send, as Send's tooltip shows them ("↵", "⌘↵", "Ctrl+↵"), or for aria-keyshortcuts */
function sendKeys(aria = false): string {
  const mod = appearanceNow().sendKey === 'mod-enter';
  if (aria) return mod ? (PLATFORM === 'darwin' ? 'Meta+Enter' : 'Control+Enter') : 'Enter';
  return mod ? (PLATFORM === 'darwin' ? '⌘↵' : 'Ctrl+↵') : '↵';
}


/** what a file is called on its tile: "PDF", "DOCX" (its extension), else nothing */
const extOf = (name: string): string => /\.([a-z0-9]{1,5})$/i.exec(name)?.[1]?.toUpperCase() ?? '';

/** A file's tile with no picture of its own: its icon, its extension and its name. */
function FileFace({ name }: { name: string }) {
  const ext = extOf(name);
  return (
    <span className="flex size-full flex-col items-center justify-center gap-0.5 px-1 text-center">
      <Icon icon={File} size={18} className="text-muted" />
      {ext ? <span className="text-tiny font-medium tracking-wide text-fg-2">{ext}</span> : null}
      <span className="line-clamp-1 max-w-full text-tiny break-all text-muted">{name}</span>
    </span>
  );
}

/** A preview with the file's name along its foot (a picture says nothing about what the file is called). */
function Preview({ src, name, video }: { src: string; name: string; video?: boolean }) {
  return (
    <>
      {video
        ? <video src={src} muted playsInline preload="metadata" className="size-full object-cover" />
        : <img src={src} alt="" className="size-full object-cover" />}
      <span className="absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/65 to-transparent px-1.5 pt-3 pb-1 text-tiny leading-none text-white">{name}</span>
    </>
  );
}

/**
 * A file attached by path on this Mac: the system's own thumbnail of it (Quick Look on macOS, the shell on Windows: a
 * PDF's first page, a document's, a picture, a clip's frame), else its icon and extension.
 */
function PathPreview({ path }: { path: string }) {
  const name = basename(path);
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setThumb(null);
    void native().fileThumbnail?.(path).then((t) => { if (alive) setThumb(t); }).catch(() => undefined);
    return () => { alive = false; };
  }, [path]);
  return thumb ? <Preview src={thumb} name={name} /> : <FileFace name={name} />;
}

/** A file on its way to a remote computer (its bytes are here): a picture or a clip shows itself, the rest its icon. */
function BlobPreview({ file }: { file: globalThis.File }) {
  const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!kind) return;
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file, kind]);
  return url ? <Preview src={url} name={file.name} video={kind === 'video'} /> : <FileFace name={file.name} />;
}

/** A text file attached here (a long paste goes in as one): a click shows what's in it. */
function TextPreview({ file }: { file: globalThis.File }) {
  const t = useT();
  const [text, setText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || text !== null) return;
    let alive = true;
    void file.text().then((s) => { if (alive) setText(s); }, () => { if (alive) setText(''); });
    return () => { alive = false; };
  }, [open, file, text]);
  return (
    <>
      <button ref={anchor} type="button" aria-label={t('chat.composer.showText', { name: file.name })} aria-expanded={open} onClick={() => setOpen((o) => !o)} className="block size-full cursor-pointer focus-visible:outline-none">
        <FileFace name={file.name} />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} side="top" label={file.name} className="w-[420px] max-w-[calc(100vw-32px)] rounded-card">
        <pre className="selectable max-h-[50vh] overflow-auto p-3.5 font-mono text-note break-words whitespace-pre-wrap text-fg-2">{text ?? ''}</pre>
      </Popover>
    </>
  );
}

function Tile({ onRemove, label, children }: { onRemove: () => void; label: string; children: React.ReactNode }) {
  const t = useT();
  return (
    <div
      className="group/tile relative size-16 shrink-0 overflow-hidden rounded-card border border-border-subtle bg-surface-2"
      title={label}
      onContextMenu={contextMenu([{ label: t('ctx.remove'), icon: X, onSelect: onRemove }])}
    >
      {children}
      <button type="button" aria-label={t('chat.composer.remove', { name: label })} onClick={onRemove} className="ab-pill absolute top-1 end-1 flex size-5 items-center justify-center rounded-md bg-[color:var(--ab-popover)] text-muted shadow-sm hover:text-fg">
        <Icon icon={X} size={11} />
      </button>
    </div>
  );
}

/**
 * The prominent round button: send, voice mode and stop. `chat-send` / `chat-round`: the Messages theme's hooks
 * (themes/messages.css), which draws the composer as floating pieces: send and stop a larger solid circle, the voice
 * button and + round glass, the field a pill of its own.
 */
export const SEND = cn(
  // Rare UI's send button: a circle (the bot's colour, set by the composer; ink where there is no bot) that gives under
  // the pointer and springs back, faint while there is nothing to send
  'chat-send ab-press ab-pill squircle flex shrink-0 items-center justify-center rounded-control bg-fg text-[color:var(--ab-inverse)]',
  'focus-visible:outline-none disabled:opacity-20',
);

const ADD = 'chat-round ab-edge ab-press ab-pill squircle flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-2 text-fg/80 hover:bg-surface-3 hover:text-fg focus-visible:outline-none aria-expanded:bg-surface-3 aria-expanded:text-fg';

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
  const attach = async () => {
    // (the menu gives the focus back to +, where Enter would open it again: it goes to the words, and sends)
    if (onBlobs) { pickBrowserFiles((picked) => { onBlobs(picked); focus.current?.focus(); }); return; }
    const picked = await native().pickFiles({ multiple: true });
    if (picked.length) onFiles(picked);
    focus.current?.focus();
  };
  if (!extra.length) {
    if (!files) return null;
    return (
      <Tooltip label={t('composer.attach')} side="top">
        <button type="button" aria-label={t('composer.attach')} onClick={() => void attach()} className={ADD}>
          <Icon icon={Plus} size={16} strokeWidth={2} />
        </button>
      </Tooltip>
    );
  }
  return (
    <Menu
      align="start"
      className="min-w-[210px]"
      trigger={(p) => (
        <button {...p} type="button" aria-label={t('composer.add')} className={ADD}>
          <Icon icon={Plus} size={16} strokeWidth={2} />
        </button>
      )}
      items={[
        ...(files ? [{ label: t('chat.composer.attachFiles'), icon: Paperclip, onSelect: () => void attach() }, 'separator' as const] : []),
        ...extra,
      ]}
    />
  );
});

export function Composer({ thread, bot, draftKey, placeholder, onSend, autoFocus = true, docked, plain = false, takesFiles = false, onStop, addItems, onVoiceText, footer, mentionable }: ComposerProps) {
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
  /** Prompt recall: which sent prompt is in the box (index into `sentPrompts`), while it is unedited */
  const recall = useRef<{ i: number; text: string } | null>(null);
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
    // (Settings can bring this chat up behind itself: the keyboard stays in Settings)
    if (autoFocus && getState().settingsSection === null) ta.current?.focus();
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
  // files dropped on the chat around it, or left for it by another page (DropZone)
  const addDropped = useRef<(files: globalThis.File[]) => void>(() => undefined);
  useEffect(() => {
    const onDrop = (e: Event) => {
      const d = (e as CustomEvent<DropRequest>).detail;
      if (d.draftKey === draftKey) { addDropped.current(d.files); ta.current?.focus(); }
    };
    window.addEventListener(DROP_EVENT, onDrop);
    const files = takeFiles(draftKey);
    if (files.length) addDropped.current(files);
    return () => window.removeEventListener(DROP_EVENT, onDrop);
  }, [draftKey]);
  useEffect(() => { drafts.set(draftKey, text); }, [draftKey, text]);
  // words added to its draft from elsewhere (draftTo.ts: the Dashboard's own window asks the bot)
  useEffect(() => {
    const onDraft = (e: Event) => { if ((e as CustomEvent<string>).detail === draftKey) { setText(drafts.get(draftKey) ?? ''); ta.current?.focus(); } };
    window.addEventListener(DRAFT_EVENT, onDraft);
    return () => window.removeEventListener(DRAFT_EVENT, onDraft);
  }, [draftKey]);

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

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    const multi = text.includes('\n') || images.length + paths.length + files.length + quotes.length > 0;
    if (!tall) {
      if (multi || (text && el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * 1.5)) setTall(true);
      return;
    }
    if (!multi && !text) setTall(false);
  }, [text, images.length, paths.length, files.length, quotes.length, tall]);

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

  const hasDraft = text.trim().length > 0 || images.length > 0 || paths.length > 0 || files.length > 0 || quotes.length > 0;
  // the bot working doesn't hold a message back: it goes into the turn (Claude Code) or right after it
  const canSend = hasDraft;
  // the round button (send, voice mode, stop) in the bot's colour: your bubbles' own fill and white ink
  // (lib/botFill.ts). The owner's call 2026-11-27, reversing his 2026-11-17 one for the ink circle.
  const ROUND = cn(SEND, 'size-7 ab-round-in transition-[filter] duration-100 hover:brightness-90');
  const filled = useBotFill(bot?.color);
  const tone = bot ? filled : null;
  const roundStyle = tone ? { backgroundColor: tone.fill, color: tone.ink } : undefined;
  // with nothing typed, send's slot starts voice mode instead
  const voiceSlot = voice && !!bot && !hasDraft && !sending && !dictating;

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
    if (!mounted.current) {
      if (!drafts.get(draftKey)) { drafts.set(draftKey, draft.text); keepDraftExtras(draftKey, { images: draft.images, paths: draft.paths, files: draft.files, quotes: draft.quotes }); }
      return;
    }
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
      if (d.images.length) setImages((cur) => [...cur, ...d.images.map((im, i) => ({ ...im, id: `edit-${Date.now()}-${i}`, preview: `data:${im.mimeType};base64,${im.data}` }))].slice(0, 8));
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
  // a bot's chat: + is a menu of Upload files and Teach a task (show the bot once, it learns the steps), where teaching works
  const canTeach = !useCloudLacks().teach && TEACH;
  const botItems = useMemo<MenuItem[]>(() => (canTeach && bot ? [{ label: t('nav.palette.action.teach'), icon: GraduationCap, onSelect: () => ui.openModal({ kind: 'teach' }) }] : []), [canTeach, bot, t]);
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
    // ↑ in an empty box (or on an unedited recalled prompt's first line) brings back what you sent, ↓ comes forward
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey && !images.length && !paths.length && !files.length) {
      const el = e.currentTarget;
      const r = recall.current && recall.current.text === text ? recall.current : null;
      if (!r && text) return;
      const before = text.slice(0, el.selectionStart);
      const after = text.slice(el.selectionEnd);
      if (e.key === 'ArrowUp' && before.includes('\n')) return;
      if (e.key === 'ArrowDown' && (!r || after.includes('\n'))) return;
      const prompts = sentPrompts(thread?.id);
      const i = e.key === 'ArrowUp' ? (r ? r.i + 1 : 0) : r!.i - 1;
      if (e.key === 'ArrowUp' && i >= prompts.length) return;
      e.preventDefault();
      const next = i >= 0 ? prompts[i]! : '';
      recall.current = i >= 0 ? { i, text: next } : null;
      setText(next);
      requestAnimationFrame(() => { const t = ta.current; if (t) t.setSelectionRange(next.length, next.length); });
    }
  };

  /** Files to carry over to a remote computer (the size check happens here, so a file too big is refused at once). */
  const keepFiles = useCallback((picked: globalThis.File[]) => {
    const big = tooBig(picked);
    if (big) pushToast({ title: t('chat.composer.tooBig', { name: big.name }), body: cloudWords('chat.composer.tooBigBody'), level: 'error' });
    const ok = picked.filter((f) => f !== big);
    if (ok.length) { setFiles((cur) => [...cur, ...ok]); prepareUploads(ok); }
  }, []);

  /**
   * Dropped or pasted files: pictures go in as images, any other file (a song, a PDF…) is attached by its path, or, on
   * a remote computer, as the file itself.
   */
  const addFiles = async (files: globalThis.File[]) => {
    // a room's messages are words: a file goes in as its path (as + does), and one with no path here (a pasted
    // picture, or any file on a remote computer whose rooms take none) can't go at all
    if (plain && remote && takesFiles) { keepFiles(files); return; }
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
      if (img) setImages((cur) => [...cur, img].slice(0, 8));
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

  return (
    <div onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
      <div ref={box} className="relative">
        <SlashMenu items={commands} active={active} onPick={pick} onHover={setActive} />
        <MentionMenu items={mentions} active={mentionActive} at={menuAt} onPick={pickBot} onHover={setMentionActive} />
        {/* the pill: + (files) at the left, the editor, then the mic (dictation) and send (or voice mode) at the right */}
        <div
          ref={pill}
          className={cn(
            'chat-composer chat-composer-surface squircle relative grid grid-cols-[auto_minmax(0,1fr)_auto] items-end gap-2 rounded-card p-[6.5px] transition-[height,border-radius,border-color] duration-300 ease-rare motion-reduce:duration-[120ms]',
            dragging && 'border-accent',
            docked && 'rounded-t-md border-t-transparent',
          )}
          data-dragging={dragging ? '' : undefined}
          data-tall={tall ? '' : undefined}
        >
          {/* the parts by grid area (index.css .chat-composer): + | the draft | the buttons, the draft on a row of its own once tall */}
          <div className="flex [grid-area:add]">
            {plain ? (
              // a group's room: files by path on this Mac (the bots read them there), as themselves on a remote computer, and the caller's rows
              <AddButton files={!remote || takesFiles} extra={plainItems} onFiles={attachFiles} onBlobs={remote && takesFiles ? keepFiles : undefined} focus={ta} />
            ) : <AddButton extra={botItems} onFiles={attachFiles} onBlobs={remote ? keepFiles : undefined} focus={ta} />}
          </div>
          <div className={cn('chat-composer-field min-w-0 py-[3.5px] [grid-area:field]', plain && 'ps-2.5')}>
            {quotes.length ? (
              <div className="mt-1 mb-2 flex flex-col gap-1.5">
                {quotes.map((q) => (
                  <div key={q} className="group/quote flex items-start gap-1.5 rounded-control-lg bg-surface-2 py-1.5 ps-3 pe-1.5">
                    <p className="line-clamp-2 min-w-0 flex-1 py-px text-ui text-muted">{q}</p>
                    <button type="button" aria-label={t('chat.composer.removeQuote')} onClick={() => setQuotes((c) => c.filter((x) => x !== q))} className="-my-px flex size-5 shrink-0 items-center justify-center rounded-full text-muted hover:bg-fg/8 hover:text-fg active:bg-fg/12 focus-visible:outline-none">
                      <Icon icon={X} size={11} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {images.length || paths.length || files.length ? (
              <div className="mt-1 mb-2 flex flex-wrap gap-2">
                {images.map((im, i) => (
                  <Tile key={im.id} label={t('chat.composer.picture', { n: i + 1 })} onRemove={() => setImages((c) => c.filter((x) => x.id !== im.id))}>
                    <img src={im.preview} alt="" className="size-full object-cover" />
                  </Tile>
                ))}
                {paths.map((p) => (
                  <Tile key={p} label={basename(p)} onRemove={() => setPaths((c) => c.filter((x) => x !== p))}>
                    <PathPreview path={p} />
                  </Tile>
                ))}
                {files.map((f, i) => (
                  <Tile key={`${i}:${f.name}`} label={f.name} onRemove={() => setFiles((c) => c.filter((x) => x !== f))}>
                    {f.type.startsWith('text/') ? <TextPreview file={f} /> : <BlobPreview file={f} />}
                  </Tile>
                ))}
              </div>
            ) : null}
            <textarea
              dir="auto"
              ref={ta}
              data-composer
              value={text}
              onChange={(e) => { setText(e.target.value); setCaret(e.target.selectionStart); }}
              onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
              rows={1}
              aria-label={placeholder ?? t('composer.message', { name: bot?.name ?? 'Appu' })}
              placeholder={placeholder ?? (asking ? t('composer.answer') : t(running ? 'composer.tellMore' : 'composer.message', { name: bot?.name ?? 'Appu' }))}
              className="block max-h-56 min-h-[1lh] w-full resize-none bg-transparent text-copy text-fg outline-none [field-sizing:content] placeholder:text-muted placeholder:opacity-100"
            />
          </div>
          <div className="flex shrink-0 items-end justify-end gap-1 [grid-area:actions]">
          {/* talk to type: what you say goes into the draft (a group's room has its own speak-and-send button instead) */}
          {voice && !onVoiceText ? <DictateButton onText={insert} onActive={setDictating} handle={dictation} /> : null}
          {/* while the bot works and nothing is typed: Stop (typing brings Send back, and that message reaches it mid-task) */}
          {onStop && !hasDraft ? (
            <Tooltip label={t('composer.stop')} side="top">
              <button type="button" aria-label={t('composer.stop')} onClick={onStop} className={ROUND} style={roundStyle}>
                <Icon icon={Stop} size={12} className="fill-current" />
              </button>
            </Tooltip>
          ) : running && !hasDraft && thread && !thread.id.startsWith('local:') ? (
            <Tooltip label={t('composer.stop')} side="top">
              <button
                type="button"
                aria-label={t('composer.stop')}
                onClick={() => void call('chat.cancel', { threadId: thread.id }, { errorTitle: t('composer.stopFailed') })}
               
                className={ROUND}
                style={roundStyle}
              >
                <Icon icon={Stop} size={12} className="fill-current" />
              </button>
            </Tooltip>
          ) : onVoiceText && voice && !hasDraft && !sending ? (
            <DictateButton round onText={(heard) => void Promise.resolve(onVoiceText(heard)).then((ok) => { if (ok === false && mounted.current) insert(heard); })} className={cn(ROUND, 'chat-round')} style={roundStyle} />
          ) : voiceSlot && bot ? (
            <Tooltip label={t('composer.voice')} side="top">
              <button type="button" aria-label={t('composer.voice')} onClick={() => startVoice(bot.id, thread?.id ?? null)} className={cn(ROUND, 'chat-round')} style={roundStyle}>
                <Icon icon={AudioLines} size={16} />
              </button>
            </Tooltip>
          ) : dictating && !hasDraft ? null /* listening: its ✓ Done is the round button for now */ : (
            <Tooltip label={t('composer.send')} keys={sendKeys()} side="top">
              <button type="button" aria-label={t('composer.send')} aria-keyshortcuts={sendKeys(true)} disabled={!canSend} onClick={() => void send()} className={ROUND} style={roundStyle}>
                <Icon icon={ArrowUp} size={15} />
              </button>
            </Tooltip>
          )}
          </div>
        </div>
      </div>
      {/* under the pill: nothing in a bot's chat since 2026-11-17 (COMPOSER_PICKERS): the permission mode, the model with
          its effort and the context ring live in the side panel's Bot tab (features/bots/BotPanel.tsx). A group's room
          keeps its own model picker here (`footer`). */}
      {/* with the row on, in a narrow chat: the mode's label truncates first, and the model picker drops its profile's
          name, its context size, then its effort, below this row's container widths, so the model's name stays */}
      {plain ? (footer ? <div className="@container mt-1 flex items-center justify-end gap-2 pe-1">{footer}</div> : null) : !COMPOSER_PICKERS ? null : (
        <div className="@container mt-1 flex items-center justify-between gap-2 pe-1 ps-0">
          <div className="flex min-w-0 items-center"><ModePicker thread={thread} /></div>
          <div className="flex max-w-[75%] min-w-0 shrink-0 items-center justify-end gap-1">
            <ThreadModelPicker thread={thread} />
            <ContextRing thread={thread} bot={bot} />
          </div>
        </div>
      )}
    </div>
  );
}
