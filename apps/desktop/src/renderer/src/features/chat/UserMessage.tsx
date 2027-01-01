// A sent message: right-aligned, in the bot's colour (chat-core `sentBubble`: a
// text-message chat with that bot), user-variant markdown in its ink; the pictures you sent (pasted or attached) right
// over it in one box, their right edges on the bubble's, files as tiles; copy and (i) (where it was sent from, the exact time: MessageActions) show on hover to the bubble's
// left. Under it only the bot's reaction and, for a routine's prompt, "Routine" (it reads as yours otherwise).
// In the Messages theme (lib/appearance.ts) the bubble is the theme's own (`Bubble`: neutral, a tail, the time and
// ticks inside) and the bot's reaction sits on its bottom edge.
// Adapted from Synara (MIT; see THIRD_PARTY_NOTICES.md).
import { memo, useEffect, useMemo, useState } from 'react';
import type { Message, Part } from '@appubot/protocol';
import { AlertCircle, Bot as BotIcon, Clock, EyeOff, Repeat } from '../../components/ui/icons';
import { Icon, cn, contextMenu } from '../../components/ui';
import { sentMenuItems } from './chatMenus';
import { SENDING_QUIET_MS, WAITING_QUIET_MS, linkMentions, sendLimit, sendLook, splitFileLines } from '@appubot/chat-core';
import { useBotFill } from '../../lib/botFill';
import { call } from '../../lib/actions';
import { t, useT } from '../../lib/i18n';
import { ui, useStore } from '../../lib/store';
import { useMessagesTheme } from '../../lib/appearance';
import { Bubble, type BubbleSpot } from './Bubble';
import { ChatMarkdown } from './Markdown';
import { copyText } from './copyImage';
import { BESIDE, MessageActions } from './MessageActions';
import { ReactionChip } from './Reactions';
import { FileTile, ImageBox, PathChip, isPictureFile, type Picture } from './MediaParts';
import { useDeletedParts } from './deletedParts';
import { useCloudFiles } from '../cloud/cloudClient';
import { VoiceNote, type VoicePart } from '../voice/VoiceNote';
import { MAC_KEY, discardSend, isLocalId, retrySend, useOutbox, type QueuedSend } from '../../lib/outbox';
import { editUnsent } from './editSend';
import { canUnsend, editWaiting, editable, sendAgain, unsendWaiting } from './queued';
import { canDeleteMessages, deletable, deleteChatMessage } from './deleteMessage';
import { cloudWords } from '../cloud/cloudWords';
import { useOwnStatus } from '../brain/webBrainStatus';

/** How a message still on its way looks now: sent as far as the eye can tell for its first second, then pending. */
function useSendLook(q: QueuedSend | undefined): 'quiet' | 'pending' | 'failed' | null {
  const [now, setNow] = useState(() => Date.now());
  const look = q ? sendLook(q.state, q.sentAt, now) : null;
  useEffect(() => {
    if (look !== 'quiet' || !q) return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, q.sentAt + SENDING_QUIET_MS - Date.now()) + 20);
    return () => clearTimeout(t);
  }, [look, q?.sentAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return look;
}

/** what a message waits on, in words (only shown once it has waited a second) */
function waitingText(q: QueuedSend): string {
  if (q.state === 'uploading') {
    const n = q.files?.length ?? 0;
    return n > 1 ? t('chat.send.uploadingOf', { n: Math.min((q.uploaded ?? 0) + 1, n), total: n }) : t('chat.send.uploading');
  }
  if (q.state === 'sending') return t('chat.send.sending');
  if (isLocalId(q.threadId)) return t('chat.send.starting');
  return q.key === MAC_KEY ? t('chat.send.waitingApp') : cloudWords('chat.send.waitingCloud');
}

/** A file's line on a message still on its way: uploaded, uploading, or waiting its turn. */
function fileSending(q: QueuedSend, i: number): string {
  if (q.state === 'failed') return '';
  if (i < (q.uploaded ?? 0)) return t('chat.send.uploaded');
  return q.state === 'uploading' && i === (q.uploaded ?? 0) ? t('chat.send.uploading') : '';
}

/** Under a message still on its way (lib/outbox.ts): a small clock once it has waited a second, or "Not sent". */
function SendState({ q, look }: { q: QueuedSend; look: 'quiet' | 'pending' | 'failed' }) {
  useT();
  const status = useOwnStatus();
  const limit = look === 'failed' && q.key !== MAC_KEY ? sendLimit(q.code, q.key === 'own' ? status : null) : null;
  if (look === 'quiet') return null;
  if (look === 'pending') {
    return (
      <div className="flex h-6 items-center justify-end gap-1 pe-0.5 text-tiny text-muted" role="status">
        <Icon icon={Clock} size={11} />{waitingText(q)}
      </div>
    );
  }
  return (
    <div className="flex min-h-6 items-center justify-end gap-2 pe-0.5 text-tiny text-danger" role="alert" title={q.error}>
      <Icon icon={AlertCircle} size={12} className="shrink-0" />{t('chat.send.notSent')}
      {limit ? <span className="min-w-0 text-muted">{limit.text}</span> : null}
      {limit?.plans ? <button type="button" className="shrink-0 font-medium text-fg-2 underline-offset-2 hover:underline" onClick={() => ui.openPlans()}>{t('billing.choosePlan')}</button> : null}
      {!limit || limit.retry ? <button type="button" className={cn('shrink-0 underline-offset-2 hover:underline', limit?.plans ? 'text-muted' : 'font-medium text-fg-2')} onClick={() => retrySend(q.localId)}>{t('chat.failure.retry')}</button> : null}
      <button type="button" className="text-muted underline-offset-2 hover:underline" onClick={() => editUnsent(q.localId)}>{t('chat.send.edit')}</button>
      <button type="button" className="text-muted underline-offset-2 hover:underline" onClick={() => discardSend(q.localId)}>{t('common.delete')}</button>
    </div>
  );
}

/**
 * Under a message the bot hasn't read yet because it is still on the job before it (an agent that can't take a message
 * into its running turn; chat-core `waitingSends`): it says so once it has waited a moment, and offers to end the job
 * in hand so it is read now (`chat.cancel` `keepQueued`; the composer's Stop would drop the message too). The look is
 * `SendState`'s.
 */
function WaitsForBot({ msg, botName }: { msg: Message; botName?: string }) {
  useT();
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), WAITING_QUIET_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  // while it hasn't been read it can still change: taken back into the composer, or taken back (a computer from
  // before can't take one message back)
  const unsend = canUnsend();
  const act = (fn: () => Promise<unknown>) => { if (busy) return; setBusy(true); void fn().finally(() => setBusy(false)); };
  return (
    <div className="flex min-h-6 items-center justify-end gap-2 pe-0.5 text-tiny text-muted" role="status">
      <span className="inline-flex items-center gap-1"><Icon icon={Clock} size={11} />{botName ? t('chat.send.botReadsLater', { name: botName }) : t('chat.send.yourBotReadsLater')}</span>
      <button type="button" className="font-medium text-fg-2 underline-offset-2 hover:underline" onClick={() => void call('chat.cancel', { threadId: msg.threadId, keepQueued: true }, { errorTitle: t('composer.stopFailed') })}>{t('chat.send.stopAndRead')}</button>
      {unsend && editable(msg) ? <button type="button" disabled={busy} className="text-muted underline-offset-2 hover:underline" onClick={() => act(() => editWaiting(msg))}>{t('chat.send.edit')}</button> : null}
      {unsend ? <button type="button" disabled={busy} className="text-muted underline-offset-2 hover:underline" onClick={() => act(() => unsendWaiting(msg))}>{t('chat.send.unsend')}</button> : null}
    </div>
  );
}

/** Under a message the bot never read (a Stop dropped it, or it was taken back): it says so, with Send again. */
function NotRead({ msg }: { msg: Message }) {
  useT();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex min-h-6 items-center justify-end gap-2 pe-0.5 text-tiny text-muted" role="status">
      <span className="inline-flex items-center gap-1"><Icon icon={EyeOff} size={11} />{t('chat.send.notRead')}</span>
      <button type="button" disabled={busy} className="font-medium text-fg-2 underline-offset-2 hover:underline" onClick={() => { setBusy(true); void sendAgain(msg).finally(() => setBusy(false)); }}>{t('chat.send.sendAgain')}</button>
    </div>
  );
}

/**
 * Your bubble: round all over, a text message's padding and type (a group room's are the same:
 * features/groups/GroupView.tsx); the fill and ink come from `useBotFill`, set as `backgroundColor` so the sheen over it
 * (index.css `.chat-bubble-sent`) stays.
 */
export const SENT_BUBBLE = 'chat-bubble-sent squircle w-max min-w-9 rounded-[18px] px-3 py-[7px] text-lead leading-5';

/** a run of your messages: the corners where two of its bubbles meet are tighter */
const SENT_CORNERS: Record<BubbleSpot, string> = { only: '', first: 'rounded-ee-[6px]', middle: 'rounded-e-[6px]', last: 'rounded-se-[6px]' };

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
  const botColor = useStore((s) => s.bots.find((b) => b.id === s.threads.find((t) => t.id === msg.threadId)?.botId)?.color);
  const bubble = useBotFill(botColor);
  const raw = msg.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n');
  const { body: words, paths } = splitFileLines(raw);
  // @Name of one of the bots (a task handed to it: chat-core handoff.ts) as that bot's chip, as in a group room
  const bots = useStore((s) => s.bots);
  const body = useMemo(() => linkMentions(words, bots), [words, bots]);
  const deleted = useDeletedParts(msg);
  const parts = deleted.size ? msg.parts.filter((_, i) => !deleted.has(i)) : msg.parts;
  const images = parts.filter((p): p is Extract<Part, { type: 'image' }> => p.type === 'image');
  const files = parts.filter((p): p is Extract<Part, { type: 'file' }> => p.type === 'file');
  const voices = parts.filter((p): p is VoicePart => p.type === 'voice');
  const pending = useOutbox((s) => (isLocalId(msg.id) ? s.sends[msg.id] : undefined));
  const look = useSendLook(pending);
  const pictures: Picture[] = [
    ...images.map((part) => ({ part })),
    ...files.flatMap((f, i) => (isPictureFile(f.file) ? [{ file: f.file, sending: pending ? fileSending(pending, i) : undefined }] : [])),
  ];
  const themed = useMessagesTheme();
  // the bubble's inside, the same in either theme
  const inside = (
    <>
      {paths.length ? <div className="mb-1.5 flex flex-wrap justify-end gap-1.5 last:mb-0">{paths.map((p) => <PathChip key={p} path={p} />)}</div> : null}
      {body ? <ChatMarkdown text={body} variant="user" /> : null}
    </>
  );
  const dimmed = look === 'pending' || look === 'failed';
  const reacted = msg.reactions?.some((r) => r.by === 'bot');
  const marked = msg.via === 'routine' || (msg.via === 'bot' && !!msg.from);
  const remove = canDeleteMessages() && deletable(msg, { waiting }) ? () => deleteChatMessage(msg) : undefined;
  const worded = !!body || !!paths.length;
  const carried = (
    <>
      {/* pictures you sent show as themselves, side by side in one box; other files as tiles */}
      {pictures.length ? <div className="mb-1 max-w-full"><ImageBox pictures={pictures} /></div> : null}
      {files.map((f, i) => (isPictureFile(f.file) ? null : <div key={f.file.id} className="mb-1 max-w-full"><FileTile file={f.file} sending={pending ? fileSending(pending, i) : undefined} /></div>))}
      {/* a spoken message: its recording over the words that were heard */}
      {voices.map((v) => (
        <VoiceNote key={v.file.id} part={v} color={themed ? botColor : bubble.fill} className="mb-1" />
      ))}
    </>
  );

  return (
    // `data-image-gallery`: opening one of its images shows them all (imageGallery.ts)
    <div
      data-image-gallery
      className="flex w-full justify-end"
      onContextMenu={contextMenu(() => sentMenuItems({
        text: !!raw.trim(),
        failed: look === 'failed' && !!pending,
        on: {
          copy: () => copyText(raw),
          retry: () => { if (pending) retrySend(pending.localId); },
          edit: () => { if (pending) editUnsent(pending.localId); },
          discard: () => { if (pending) discardSend(pending.localId); },
          ...(remove ? { remove } : {}),
        },
      }))}
    >
      <div className="group/msg flex max-w-[80%] min-w-0 flex-col items-end gap-px">
        {/* with no words, its ⋯ stands by what it carries (BESIDE) */}
        {BESIDE && !worded ? (
          <div className="relative flex max-w-full min-w-0 flex-col items-end gap-px">
            {carried}
            <MessageActions text={raw} sent={msg} at={msg.createdAt} side="left" onDelete={remove} className="absolute end-full bottom-2 me-1.5 mb-0" />
          </div>
        ) : carried}
        {worded ? (
          <div className="flex max-w-full min-w-0 items-center gap-1.5">
            <MessageActions text={raw} sent={msg} at={msg.createdAt} side="left" onDelete={remove} />
            {themed ? (
              <Bubble side="out" spot={spot} at={msg.createdAt} pending={!!pending} className={`w-max max-w-full transition-opacity ${dimmed ? 'opacity-70' : ''}`}>{inside}</Bubble>
            ) : (
              <div
                className={`${SENT_BUBBLE} ${SENT_CORNERS[spot]} max-w-full transition-opacity ${dimmed ? 'opacity-70' : ''}`}
                style={{ backgroundColor: bubble.fill, color: bubble.ink, '--ab-fg': bubble.ink, '--ab-link': bubble.ink } as React.CSSProperties}
              >
                {inside}
              </div>
            )}
          </div>
        ) : BESIDE ? null : <MessageActions text={raw} sent={msg} at={msg.createdAt} side="left" onDelete={remove} />}
        {/* under the bubble, always shown: the bot's reaction, and "Routine" on a prompt a routine sent (you didn't type
            it, though it sits in your bubble); where any other message came from is in its (i) */}
        {reacted || marked ? (
          // Messages theme: the reaction rides the bubble's bottom edge, a line of its own only when there is more to say
          <div className={themed ? `chat-reaction-row chat-reaction-row--out text-tiny text-muted ${reacted ? '' : 'mt-0! h-5'}` : 'flex h-6 items-center justify-end gap-2 pe-0.5 text-tiny text-muted'}>
            {themed ? null : <ReactionChip msg={msg} by="bot" botName={botName} />}
            {msg.via === 'routine' ? <span className="inline-flex items-center gap-1"><Icon icon={Repeat} size={12} />{t('chat.message.routine')}</span> : null}
            {/* another bot wrote it (message_bot, a group): it sits in your bubble, so say whose it is */}
            {msg.via === 'bot' && msg.from ? <span className="inline-flex items-center gap-1"><Icon icon={BotIcon} size={12} />{t('chat.message.from', { name: msg.from.name })}</span> : null}
            {themed ? <ReactionChip msg={msg} by="bot" botName={botName} /> : null}
          </div>
        ) : null}
        {pending && look ? <SendState q={pending} look={look} /> : waiting ? <WaitsForBot msg={msg} botName={botName} /> : notRead ? <NotRead msg={msg} /> : null}
      </div>
    </div>
  );
});
