// A message you sent: on the right, in the bot's colour (chat-core `sentBubble`: a text-message chat with that bot),
// user-variant markdown in its ink. Pictures you sent (pasted or attached) sit in one box right above it, lined up
// with the bubble on the right; other files as tiles. Copy and (i) (where it was sent from, the exact time: MessageActions)
// show on hover to the bubble's left. Under it only the bot's reaction and, for a routine's prompt, "Routine" (it reads
// as yours otherwise), then how its sending is going.
// In the Messages theme (lib/appearance.ts) the bubble is the theme's own (`Bubble`: neutral, a tail, the time and
// ticks inside) and the bot's reaction sits on its bottom edge.
import { memo, useEffect, useMemo, useReducer, useState, type CSSProperties, type ReactNode } from 'react';
import type { Message, Part } from '@appubot/protocol';
import { AlertCircle, Bot as BotIcon, Clock, EyeOff, Repeat } from '../../components/ui/icons';
import { Icon, cn, contextMenu } from '../../components/ui';
import { sentMenuItems } from './chatMenus';
import { SENDING_QUIET_MS, WAITING_QUIET_MS, linkMentions, sendLook, sentBubble, splitFileLines } from '@appubot/chat-core';
import { call } from '../../lib/actions';
import { t, useT } from '../../lib/i18n';
import { useStore } from '../../lib/store';
import { useMessagesTheme } from '../../lib/appearance';
import { Bubble, type BubbleSpot } from './Bubble';
import { ChatMarkdown } from './Markdown';
import { copyText } from './copyImage';
import { MessageActions } from './MessageActions';
import { ReactionChip } from './Reactions';
import { FileTile, ImageBox, PathChip, isPictureFile, type Picture } from './MediaParts';
import { useCloudFiles } from '../cloud/cloudClient';
import { VoiceNote, type VoicePart } from '../voice/VoiceNote';
import { MAC_KEY, discardSend, isLocalId, retrySend, useOutbox, type QueuedSend } from '../../lib/outbox';
import { editUnsent } from './editSend';
import { canUnsend, editWaiting, editable, sendAgain, unsendWaiting } from './queued';
import { canDeleteMessages, deletable, deleteChatMessage } from './deleteMessage';

type Look = 'quiet' | 'pending' | 'failed';

/**
 * How a message still on its way looks right now (chat-core `sendLook`): as if sent for its first moment, then
 * pending. Draws once more when that quiet moment runs out.
 */
function useSendLook(q: QueuedSend | undefined): Look | null {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const look = q ? sendLook(q.state, q.sentAt, Date.now()) : null;
  const quietUntil = look === 'quiet' && q ? q.sentAt + SENDING_QUIET_MS : null;
  useEffect(() => {
    if (quietUntil === null) return undefined;
    const wake = setTimeout(redraw, Math.max(0, quietUntil - Date.now()) + 20);
    return () => clearTimeout(wake);
  }, [quietUntil]);
  return look;
}

/** what a message waits on, in words (only shown once it has waited a second) */
function waitingText(q: QueuedSend): string {
  switch (q.state) {
    case 'uploading': {
      const total = q.files?.length ?? 0;
      if (total <= 1) return t('chat.send.uploading');
      return t('chat.send.uploadingOf', { n: Math.min((q.uploaded ?? 0) + 1, total), total });
    }
    case 'sending': return t('chat.send.sending');
    default:
      if (isLocalId(q.threadId)) return t('chat.send.starting');
      return t(q.key === MAC_KEY ? 'chat.send.waitingApp' : 'chat.send.waitingCloud');
  }
}

/** A file's line on a message still on its way: uploaded, uploading, or waiting its turn. */
function fileSending(q: QueuedSend, i: number): string {
  const done = q.uploaded ?? 0;
  if (q.state === 'failed') return '';
  if (i < done) return t('chat.send.uploaded');
  return i === done && q.state === 'uploading' ? t('chat.send.uploading') : '';
}

/** One small line under the bubble, right-aligned: a note and what can be done about it. */
function NoteLine({ alert = false, snug = false, title, children }: { alert?: boolean; snug?: boolean; title?: string; children: ReactNode }) {
  return (
    <div
      role={alert ? 'alert' : 'status'}
      title={title}
      className={cn('flex items-center justify-end pe-0.5 text-[11px]', snug ? 'h-6 gap-1' : 'min-h-6 gap-2', alert ? 'text-danger' : 'text-muted')}
    >
      {children}
    </div>
  );
}

/** A word on a `NoteLine` that does something; `main` is the one most will want. */
function NoteAction({ main = false, disabled, onClick, children }: { main?: boolean; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={cn('underline-offset-2 hover:underline', main ? 'font-medium text-fg-2' : 'text-muted')}>
      {children}
    </button>
  );
}

/** Under a message still on its way (lib/outbox.ts): a small clock once it has waited a second, or "Not sent". */
function SendState({ q, look }: { q: QueuedSend; look: Look }) {
  useT();
  if (look === 'quiet') return null;
  if (look === 'pending') return <NoteLine snug><Icon icon={Clock} size={11} />{waitingText(q)}</NoteLine>;
  return (
    <NoteLine alert title={q.error}>
      <Icon icon={AlertCircle} size={12} />{t('chat.send.notSent')}
      <NoteAction main onClick={() => retrySend(q.localId)}>{t('chat.failure.retry')}</NoteAction>
      <NoteAction onClick={() => editUnsent(q.localId)}>{t('chat.send.edit')}</NoteAction>
      <NoteAction onClick={() => discardSend(q.localId)}>{t('common.delete')}</NoteAction>
    </NoteLine>
  );
}

/** Runs one of a line's actions at a time: `busy` while it is under way. */
function useOneAtATime(): [busy: boolean, run: (job: () => Promise<unknown>) => void] {
  const [busy, setBusy] = useState(false);
  const run = (job: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void job().finally(() => setBusy(false));
  };
  return [busy, run];
}

/**
 * Under a message the bot hasn't read yet because it is still on the job before it (an agent that can't take a message
 * into its running turn; chat-core `waitingSends`): it says so once it has waited a moment, and offers to end the job
 * in hand so it is read now (`chat.cancel` `keepQueued`; the composer's Stop would drop the message too).
 */
function WaitsForBot({ msg, botName }: { msg: Message; botName?: string }) {
  useT();
  const [due, setDue] = useState(false);
  const [busy, run] = useOneAtATime();
  useEffect(() => {
    const wake = setTimeout(() => setDue(true), WAITING_QUIET_MS);
    return () => clearTimeout(wake);
  }, []);
  if (!due) return null;
  // while it hasn't been read it can still change: taken back into the composer, or taken back (a computer from
  // before can't take one message back)
  const takeBack = canUnsend();
  const stopAndRead = () => void call('chat.cancel', { threadId: msg.threadId, keepQueued: true }, { errorTitle: t('composer.stopFailed') });
  return (
    <NoteLine>
      <span className="inline-flex items-center gap-1"><Icon icon={Clock} size={11} />{botName ? t('chat.send.botReadsLater', { name: botName }) : t('chat.send.yourBotReadsLater')}</span>
      <NoteAction main onClick={stopAndRead}>{t('chat.send.stopAndRead')}</NoteAction>
      {takeBack && editable(msg) ? <NoteAction disabled={busy} onClick={() => run(() => editWaiting(msg))}>{t('chat.send.edit')}</NoteAction> : null}
      {takeBack ? <NoteAction disabled={busy} onClick={() => run(() => unsendWaiting(msg))}>{t('chat.send.unsend')}</NoteAction> : null}
    </NoteLine>
  );
}

/** Under a message the bot never read (a Stop dropped it, or it was taken back): it says so, with Send again. */
function NotRead({ msg }: { msg: Message }) {
  useT();
  const [busy, run] = useOneAtATime();
  return (
    <NoteLine>
      <span className="inline-flex items-center gap-1"><Icon icon={EyeOff} size={11} />{t('chat.send.notRead')}</span>
      <NoteAction main disabled={busy} onClick={() => run(() => sendAgain(msg))}>{t('chat.send.sendAgain')}</NoteAction>
    </NoteLine>
  );
}

/**
 * Your bubble: round all over, a text message's padding and type (a group room's are the same:
 * features/groups/GroupView.tsx); the fill and ink come from `sentBubble`, set as `backgroundColor` so the sheen over it
 * (index.css `.chat-bubble-sent`) stays.
 */
export const SENT_BUBBLE = 'chat-bubble-sent squircle w-max min-w-9 rounded-[18px] px-3 py-[7px] text-lead leading-5';

/** In a run of your messages, the corners on your side where two bubbles meet tighten to 6px. */
function runCorners(spot: BubbleSpot): string {
  if (spot === 'first') return 'rounded-ee-[6px]';
  if (spot === 'middle') return 'rounded-e-[6px]';
  if (spot === 'last') return 'rounded-se-[6px]';
  return '';
}

/** The plain theme's bubble, filled with the bot's colour; links and text inside take its ink. */
function SentBubble({ color, spot, dimmed, children }: { color: string | undefined; spot: BubbleSpot; dimmed: boolean; children: ReactNode }) {
  const tone = sentBubble(color ?? '#8e8e93');
  const paint = { backgroundColor: tone.fill, color: tone.ink, '--ab-fg': tone.ink, '--ab-link': tone.ink } as CSSProperties;
  return <div className={cn(SENT_BUBBLE, runCorners(spot), 'max-w-full transition-opacity', dimmed && 'opacity-70')} style={paint}>{children}</div>;
}

type ImagePart = Extract<Part, { type: 'image' }>;
type FilePart = Extract<Part, { type: 'file' }>;

/** A message's parts by kind: its words (file lines split off), pictures, other files and voice notes. */
function partsOf(msg: Message) {
  const raw = msg.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  const images: ImagePart[] = [];
  const files: FilePart[] = [];
  const voices: VoicePart[] = [];
  for (const p of msg.parts) {
    if (p.type === 'image') images.push(p);
    else if (p.type === 'file') files.push(p);
    else if (p.type === 'voice') voices.push(p as VoicePart);
  }
  return { raw, ...splitFileLines(raw), images, files, voices };
}

/** Under the bubble, always shown: the bot's reaction, "Routine" on a routine's prompt, and whose it is if a bot wrote it. */
function SentMarks({ msg, botName, themed }: { msg: Message; botName?: string; themed: boolean }) {
  const reacted = !!msg.reactions?.some((r) => r.by === 'bot');
  const routine = msg.via === 'routine';
  // another bot wrote it (message_bot, a group): it sits in your bubble, so say whose it is
  const fromBot = msg.via === 'bot' && msg.from ? msg.from.name : null;
  if (!reacted && !routine && !fromBot) return null;
  const reaction = <ReactionChip msg={msg} by="bot" botName={botName} />;
  // Messages theme: the reaction rides the bubble's bottom edge, a line of its own only when there is more to say
  const row = themed
    ? cn('chat-reaction-row chat-reaction-row--out text-[11px] text-muted', !reacted && 'mt-0! h-5')
    : 'flex h-6 items-center justify-end gap-2 pe-0.5 text-[11px] leading-[1.625] text-muted';
  return (
    <div className={row}>
      {themed ? null : reaction}
      {routine ? <span className="inline-flex items-center gap-1"><Icon icon={Repeat} size={12} />{t('chat.message.routine')}</span> : null}
      {fromBot ? <span className="inline-flex items-center gap-1"><Icon icon={BotIcon} size={12} />{t('chat.message.from', { name: fromBot })}</span> : null}
      {themed ? reaction : null}
    </div>
  );
}

export const UserMessage = memo(function UserMessage({ msg, botName, waiting, notRead, spot = 'only' }: {
  msg: Message; botName?: string;
  /** the bot is still on the job before it and reads it after (`WaitsForBot`) */
  waiting?: boolean;
  /** the bot never read it: a Stop dropped it, or it was taken back (`NotRead`) */
  notRead?: boolean;
  /** where it sits in a run of your messages */
  spot?: BubbleSpot;
}) {
  // a cloud computer's pictures come through its channel: re-render once their bytes are here
  useCloudFiles((s) => s.rev);
  useT();
  const botColor = useStore((s) => s.bots.find((b) => b.id === s.threads.find((th) => th.id === msg.threadId)?.botId)?.color);
  const { raw, body: words, paths, images, files, voices } = partsOf(msg);
  // @Name of one of the bots (a task handed to it: chat-core handoff.ts) shows as that bot's chip
  const bots = useStore((s) => s.bots);
  const body = useMemo(() => linkMentions(words, bots), [words, bots]);
  const queued = useOutbox((s) => (isLocalId(msg.id) ? s.sends[msg.id] : undefined));
  const look = useSendLook(queued);
  const uploadNote = (i: number) => (queued ? fileSending(queued, i) : undefined);
  const pictures: Picture[] = images.map((part): Picture => ({ part }));
  files.forEach((f, i) => { if (isPictureFile(f.file)) pictures.push({ file: f.file, sending: uploadNote(i) }); });
  const themed = useMessagesTheme();
  const dimmed = look === 'pending' || look === 'failed';
  const remove = canDeleteMessages() && deletable(msg, { waiting }) ? () => deleteChatMessage(msg) : undefined;
  const actions = <MessageActions text={raw} sent={msg} at={msg.createdAt} side="left" onDelete={remove} />;
  // the bubble's inside, the same in either theme
  const inside = (
    <>
      {paths.length ? <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 last:mb-0">{paths.map((p) => <PathChip key={p} path={p} />)}</div> : null}
      {body ? <ChatMarkdown text={body} variant="user" /> : null}
    </>
  );
  const onMenu = contextMenu(() => sentMenuItems({
    text: !!raw.trim(),
    failed: look === 'failed' && !!queued,
    on: {
      copy: () => copyText(raw),
      retry: () => { if (queued) retrySend(queued.localId); },
      edit: () => { if (queued) editUnsent(queued.localId); },
      discard: () => { if (queued) discardSend(queued.localId); },
      ...(remove ? { remove } : {}),
    },
  }));
  let below: ReactNode = null;
  if (queued && look) below = <SendState q={queued} look={look} />;
  else if (waiting) below = <WaitsForBot msg={msg} botName={botName} />;
  else if (notRead) below = <NotRead msg={msg} />;

  // `data-image-gallery`: opening one of its images shows them all (imageGallery.ts)
  return (
    <div className="flex w-full justify-end" data-image-gallery onContextMenu={onMenu}>
      <div className="group/msg flex max-w-[80%] min-w-0 flex-col items-end gap-px">
        {/* pictures side by side in one box, other files as tiles, a spoken message as its recording */}
        {pictures.length ? <div className="mb-1"><ImageBox pictures={pictures} /></div> : null}
        {files.map((f, i) => (isPictureFile(f.file) ? null : <div key={f.file.id} className="mb-1"><FileTile file={f.file} sending={uploadNote(i)} /></div>))}
        {voices.map((v) => <VoiceNote key={v.file.id} part={v} color={botColor} className="mb-1" />)}
        {body || paths.length ? (
          <div className="flex max-w-full min-w-0 items-center gap-1.5">
            {actions}
            {themed
              ? <Bubble side="out" spot={spot} at={msg.createdAt} pending={!!queued} className={cn('w-max max-w-full transition-opacity', dimmed && 'opacity-70')}>{inside}</Bubble>
              : <SentBubble color={botColor} spot={spot} dimmed={dimmed}>{inside}</SentBubble>}
          </div>
        ) : actions}
        <SentMarks msg={msg} botName={botName} themed={themed} />
        {below}
      </div>
    </div>
  );
});
