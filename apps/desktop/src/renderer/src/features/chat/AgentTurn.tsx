// One reply from the bot, read as text messages: its words in bubbles on the left (a run of them joined at the
// corners), what it asks or sends you along the way, a failure card or a "Stopped" line when it didn't finish, and
// your reaction under it. While it works, the bubbles so far sit over a status row (the bot's avatar, what it is
// doing in plain words, and for how long), which lingers a moment once the reply is in and then folds away. With
// Settings › Appearance › Chat shows: Everything, the bot's work reads as a trail above the reply (WorkTrail.tsx).
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ownThread, stripCitations, stripMarkdown, unreadMark, type Bot, type Message, type Part } from '@appubot/protocol';
import {
  answerOnly, botWorkKind, botWorkMood, isMemoryNoticePart, layoutTurn, linkMentions, liveAnswerParts, liveStepLabel,
  reactionBy, spanText, type BotMood, type BotWork, type Indexed,
} from '@appubot/chat-core';
import { BotAvatar, cn, contextMenu } from '../../components/ui';
import { AiStatus } from '../../components/rare/AiStatus';
import { useMessagesTheme, useWorkTrail } from '../../lib/appearance';
import { call } from '../../lib/actions';
import { t, useT } from '../../lib/i18n';
import { isLocalId } from '../../lib/outbox';
import { onSameBeat } from '../../lib/sameBeat';
import { useStore } from '../../lib/store';
import { VoiceNote } from '../voice/VoiceNote';
import { Bubble, type BubbleSpot } from './Bubble';
import { replyMenuItems } from './chatMenus';
import { copyText } from './copyImage';
import { canDeleteMessages, deletable, deleteChatMessage } from './deleteMessage';
import { FailureCard } from './FailureCard';
import { FormCard } from './FormCard';
import { LiveElapsed } from './LiveTimer';
import { ChatMarkdown } from './Markdown';
import { FileTile, ImageBox, isPictureFile, type Picture } from './MediaParts';
import { MessageActions } from './MessageActions';
import { Notice } from './Notices';
import { PagePart } from './PagePart';
import { QuestionCard } from './QuestionCard';
import { selectedQuote, sendQuote } from './QuoteSelection';
import { ReactionChip, reactTo } from './Reactions';
import { WorkTrail } from './WorkTrail';

/** How long the status row stays under a reply that has just come in before it folds (index.css .chat-working-leave). */
export const WORKING_LINGER_MS = 500;
/** How long that fold takes. */
const WORKING_FOLD_MS = 240;

/** A reply that has said nothing new for this long, with none of its own steps still running, offers Stop. */
export const QUIET_TURN_MS = 5 * 60_000;

/** A text message's corners, 16px: where bubbles of one run meet on the bot's side, they tighten to 4px. */
export const BUBBLE_CORNERS: Record<BubbleSpot, string> = {
  only: 'squircle rounded-[16px]',
  first: 'squircle rounded-[16px] rounded-es-[4px]',
  middle: 'squircle rounded-[16px] rounded-s-[4px]',
  last: 'squircle rounded-[16px] rounded-ss-[4px]',
};

/**
 * The bot's bubble: its fill with a faint sheen at the top (index.css `.chat-bubble-reply`), no edge or shadow, 12 by 7
 * padding round 15px text, and at most 58% of the column (a table or code block may run wider: index.css). Group
 * rooms and the floating talk window draw their bots' bubbles with it too.
 */
export const REPLY_BUBBLE = 'chat-bubble-reply w-fit max-w-[58%] min-w-9 bg-agent-bubble px-3 py-[7px]';

/** What a reply's parts need to draw themselves. */
interface Look {
  streaming: boolean;
  /** the part still being written, while streaming */
  newest: number;
  botName: string;
  botId?: string;
  botColor?: string;
  /** bots an @Name in the text may mean, drawn as that bot's chip */
  bots: readonly Bot[];
  /** where each text bubble sits in its run, by part index */
  spots?: Map<number, BubbleSpot>;
  /** the Messages theme's time inside each bubble (a settled reply only) */
  stamp?: number;
  /** a settled bubble's hover actions, given its part index and words */
  actions?: (index: number, text: string) => ReactNode;
}

/** Each text bubble's place in its run: alone, first, in the middle or last. */
function spotsOf(items: readonly Indexed[]): Map<number, BubbleSpot> {
  const said = items.filter((x) => x.part.type === 'text' && x.part.text.trim()).map((x) => x.index);
  const spots = new Map<number, BubbleSpot>();
  said.forEach((index, n) => {
    const last = said.length - 1;
    spots.set(index, last === 0 ? 'only' : n === 0 ? 'first' : n === last ? 'last' : 'middle');
  });
  return spots;
}

/** One text message from the bot, with its hover actions on its right. */
function ReplyBubble({ spot = 'only', stamp, actions, children }: { spot?: BubbleSpot; stamp?: number; actions?: ReactNode; children: ReactNode }) {
  const themed = useMessagesTheme();
  return (
    <div className="group/msg flex min-w-0 items-center justify-start gap-1.5">
      {themed
        ? <Bubble side="in" spot={spot} at={stamp} className="w-fit max-w-[88%]">{children}</Bubble>
        : <div className={cn(REPLY_BUBBLE, BUBBLE_CORNERS[spot])}>{children}</div>}
      {actions}
    </div>
  );
}

/** One part of the reply that isn't a picture. */
function ReplyPart({ item: { part, index }, look }: { item: Indexed; look: Look }): ReactNode {
  if (part.type === 'text') {
    if (!part.text.trim()) return null;
    return (
      <ReplyBubble spot={look.spots?.get(index)} stamp={look.stamp} actions={look.actions?.(index, part.text)}>
        <ChatMarkdown text={linkMentions(part.text, look.bots)} streaming={look.streaming && index === look.newest} />
      </ReplyBubble>
    );
  }
  if (part.type === 'file') return <FileTile file={part.file} />;
  if (part.type === 'page') return <PagePart part={part} />;
  // a voice note is as wide as its player
  if (part.type === 'voice') return <VoiceNote part={part} color={look.botColor} className="self-start" />;
  if (part.type === 'question') {
    return part.form
      ? <FormCard part={part} botName={look.botName} botId={look.botId} botColor={look.botColor} expired={!look.streaming} />
      : <QuestionCard part={part} botName={look.botName} botColor={look.botColor} expired={!look.streaming} />;
  }
  if (part.type === 'system') return isMemoryNoticePart(part) ? null : <Notice part={part} />;
  return null;
}

/** A part that shows as a picture: an image, or a file that is one. */
function asPicture(part: Part): Picture | undefined {
  if (part.type === 'image') return part.data || part.url ? { part } : undefined;
  if (part.type === 'file' && isPictureFile(part.file)) return { file: part.file };
  return undefined;
}

/** The reply's parts top to bottom, pictures next to each other sharing one box. */
function ReplyParts({ items, look }: { items: readonly Indexed[]; look: Look }) {
  const out: ReactNode[] = [];
  let pictures: { key: number; list: Picture[] } | null = null;
  const flush = () => {
    if (pictures) out.push(<ImageBox key={`img${pictures.key}`} pictures={pictures.list} />);
    pictures = null;
  };
  for (const item of items) {
    const picture = asPicture(item.part);
    if (picture) {
      if (pictures) pictures.list.push(picture);
      else pictures = { key: item.index, list: [picture] };
      continue;
    }
    flush();
    if (item.part.type !== 'image') out.push(<ReplyPart key={item.index} item={item} look={look} />);
  }
  flush();
  return <div className="flex min-w-0 flex-col gap-1">{out}</div>;
}

/** A reply read aloud goes first, ahead of the words under it; it may be all the reply has. */
export function voiceFirst(items: Indexed[]): Indexed[] {
  const spoken = (x: Indexed) => x.part.type === 'voice' && x.part.kind === 'reply';
  return items.some(spoken) ? [...items.filter(spoken), ...items.filter((x) => !spoken(x))] : items;
}

/**
 * While the bot works: its avatar (working, or hopping when it waits for you), what it is doing now in plain words
 * (chat-core `liveStepLabel`: "Reading report.md", "Typing…"), shimmering, and for how long. Before its first step it
 * says "Working"; it never names a tool or shows a command. A bot working on a task handed over from this chat
 * (`Message.from`) is named instead. Memoised so the text streaming in above doesn't redraw it.
 */
const BotWorkingRow = memo(function BotWorkingRow({ threadId, since, botId, step, mood, work }: {
  threadId: string;
  since: number;
  /** the bot a task was handed to, when it isn't the chat's own */
  botId?: string;
  step?: string;
  mood?: BotMood;
  work?: BotWork;
}) {
  useT();
  const chatBotId = useStore((s) => s.threads.find((x) => x.id === threadId)?.botId);
  const bot = useStore((s) => s.bots.find((b) => b.id === (botId ?? chatBotId)));
  const waiting = useStore((s) => (botId
    ? s.threads.some((x) => x.botId === botId && ownThread(x) && x.status === 'waiting')
    : s.threads.find((x) => x.id === threadId)?.status === 'waiting'));
  const WORKING_STATES = { working: { label: t('chat.turn.working'), active: true }, 'needs-you': { label: t('chat.turn.waitingForYou'), active: false } };
  const named = botId && bot ? bot.name : undefined;
  const label = waiting
    ? (named ? t('chat.turn.botWaiting', { name: named }) : WORKING_STATES['needs-you'].label)
    : (named ? t('chat.turn.botWorking', { name: named }) : (step ?? WORKING_STATES.working.label));
  return (
    <AiStatus
      ref={onSameBeat}
      className="py-1"
      state={waiting ? 'needs-you' : 'working'}
      states={WORKING_STATES}
      label={label}
      icon={<BotAvatar bot={bot} size={26} mood={waiting ? 'needs-you' : mood ?? 'working'} work={work} />}
      iconSize={26}
      time={<LiveElapsed since={since} />}
    />
  );
});

/** The status row for a message, with what its parts say the bot is doing (nothing of the sort for a handed-over task). */
function WorkingRowFor({ msg }: { msg: Message }) {
  const own = !msg.from;
  const step = useMemo(() => (own ? liveStepLabel(msg.parts) : undefined), [own, msg.parts]);
  const mood = useMemo(() => (own ? botWorkMood(msg.parts) : undefined), [own, msg.parts]);
  const work = useMemo(() => (own ? botWorkKind(msg.parts) : undefined), [own, msg.parts]);
  return <BotWorkingRow threadId={msg.threadId} since={msg.createdAt} botId={msg.from?.botId} step={step} mood={mood} work={work} />;
}

/** True from the moment a reply stops streaming until its status row has lingered and folded; false again if it restarts. */
export function useWorkingLeave(streaming: boolean): boolean {
  const [leaving, setLeaving] = useState(false);
  const before = useRef(streaming);
  useEffect(() => {
    const justEnded = before.current && !streaming;
    before.current = streaming;
    if (streaming) setLeaving(false);
    if (!justEnded) return;
    setLeaving(true);
    const done = setTimeout(() => setLeaving(false), WORKING_LINGER_MS + WORKING_FOLD_MS);
    return () => clearTimeout(done);
  }, [streaming]);
  return leaving;
}

/** How long a streaming reply has been quiet, once that is QUIET_TURN_MS or more; null otherwise, while one of its steps still runs, or while it waits for you. */
export function quietFor(parts: readonly Part[], since: number, now: number, waitingOnYou: boolean): number | null {
  if (waitingOnYou) return null;
  const tail = parts.at(-1);
  if (tail?.type === 'tool_call' && (tail.status === 'pending' || tail.status === 'in_progress')) return null;
  return now - since >= QUIET_TURN_MS ? now - since : null;
}

/** When each streaming reply's parts last changed here, kept while its chat is closed and opened again. */
const changedAt = new Map<string, { parts: readonly Part[]; at: number }>();

/** Under a reply gone quiet: for how long, in whole minutes, and Stop. */
function QuietNotice({ msg }: { msg: Message }) {
  useT();
  const waitingOnYou = useStore((s) => s.threads.find((x) => x.id === msg.threadId)?.status === 'waiting');
  const known = changedAt.get(msg.id);
  if (known?.parts !== msg.parts) changedAt.set(msg.id, { parts: msg.parts, at: Date.now() });
  const since = changedAt.get(msg.id)!.at;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => () => {
    const latest = useStore.getState().convo[msg.threadId]?.byId[msg.id];
    if (latest?.status !== 'streaming') changedAt.delete(msg.id);
  }, [msg.id, msg.threadId]);
  const quiet = quietFor(msg.parts, since, Math.max(now, since), waitingOnYou);
  if (quiet === null) return null;
  const stop = () => void call('chat.cancel', { threadId: msg.threadId }, { errorTitle: t('composer.stopFailed') });
  return (
    <div role="status" className="flex h-6 items-center gap-2 ps-0.5 text-[11px] text-muted">
      <span>{t('chat.turn.quiet', { time: spanText(quiet - (quiet % 60_000)) })}</span>
      <button type="button" onClick={stop} className="font-medium text-fg-2 underline-offset-2 hover:underline">{t('composer.stop')}</button>
    </div>
  );
}

/** A reply still coming in: what it has sent so far, then the status row (unless the work trail shows it), then the quiet notice. */
function StreamingReply({ msg, look, trail }: { msg: Message; look: Look; trail: boolean }) {
  const items = useMemo(() => voiceFirst(liveAnswerParts(msg.parts)), [msg.parts]);
  const themed = useMessagesTheme();
  const spots = useMemo(() => (themed ? spotsOf(items) : undefined), [themed, items]);
  return (
    <div className="flex flex-col">
      {items.length ? <div className="pb-1"><ReplyParts items={items} look={{ ...look, spots }} /></div> : null}
      {trail && !msg.from ? null : <WorkingRowFor msg={msg} />}
      {msg.from || isLocalId(msg.id) ? null : <QuietNotice msg={msg} />}
    </div>
  );
}

/** A finished reply's words, joined as plain paragraphs (what copying the reply copies). */
const replyText = (msg: Message): string => layoutTurn(msg.parts).answer
  .flatMap((x) => (x.part.type === 'text' && x.part.text.trim() ? [x.part.text] : []))
  .join('\n\n');

/** A finished reply: its bubbles, each with its actions, then what went wrong, "Stopped" or your reaction. */
function FinishedReply({ msg, look, endAt }: { msg: Message; look: Look; endAt: number }) {
  useT();
  const themed = useMessagesTheme();
  const failed = msg.status === 'error';
  // a failed reply's own error line is left out: the failure card under it says it, with what fixes it
  const items = useMemo(() => {
    const shown = answerOnly(layoutTurn(msg.parts)).filter((x) => !(failed && x.part.type === 'system' && x.part.level === 'error'));
    return voiceFirst(shown);
  }, [msg.parts, failed]);
  const remove = canDeleteMessages() && deletable(msg) ? () => deleteChatMessage(msg) : undefined;
  const actions = (_index: number, text: string) => <MessageActions text={text} msg={msg} at={endAt} side="right" replied onDelete={remove} />;
  return (
    <div className="group/turn flex flex-col pb-3.5">
      {items.length ? <ReplyParts items={items} look={{ ...look, stamp: endAt, spots: spotsOf(items), actions }} /> : null}
      {failed ? <div className={items.length ? 'mt-1.5' : undefined}><FailureCard msg={msg} botName={look.botName} /></div> : null}
      {msg.status === 'cancelled' ? <StoppedLine /> : null}
      {reactionBy(msg, 'user')
        ? <div className={themed ? 'chat-reaction-row chat-reaction-row--in' : 'mt-1'}><ReactionChip msg={msg} by="user" /></div>
        : null}
    </div>
  );
}

/** Under a reply that was stopped, so it never reads as finished. */
function StoppedLine() {
  useT();
  return (
    <div className="flex h-6 items-center gap-1 ps-0.5 text-[11px] text-muted">
      <span aria-hidden className="block size-2 rounded-[2px] bg-current opacity-70" />
      {t('chat.turn.stopped')}
    </div>
  );
}

/**
 * A reply from a bot this chat handed a task to (`@Name`, chat-core handoff.ts): that bot's picture beside it and its
 * name over it in its colour, as in a group room. The chat's own bot shows neither. A bot that has gone keeps its name.
 */
function HandedOver({ from, children }: { from: NonNullable<Message['from']>; children: ReactNode }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === from.botId));
  const ink = bot ? `color-mix(in srgb, ${bot.color} 82%, var(--ab-fg))` : undefined;
  return (
    <div className="flex items-start gap-2">
      <span className="w-[28px] shrink-0"><BotAvatar bot={bot} size={28} still /></span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-1 max-w-full truncate ps-1 text-note leading-4 font-semibold" style={{ color: ink }}>{from.name}</div>
        {children}
      </div>
    </div>
  );
}

/** A reply's right-click menu (chatMenus.ts): copy as text or Markdown, Quote a selection, React, Delete. */
function replyMenu(msg: Message) {
  const markdown = stripCitations(replyText(msg));
  const quote = selectedQuote(msg.threadId);
  const remove = canDeleteMessages() && deletable(msg) ? () => deleteChatMessage(msg) : undefined;
  return replyMenuItems({
    text: markdown.trim() !== '',
    quote: !!quote,
    reacted: reactionBy(msg, 'user') ?? null,
    on: {
      copy: () => copyText(stripMarkdown(markdown)),
      copyMarkdown: () => copyText(markdown),
      quote: () => sendQuote(msg.threadId, quote),
      react: (emoji) => void reactTo(msg, emoji),
      ...(remove ? { remove } : {}),
    },
  });
}

/** When a reply ended: the time it stopped streaming, held there even if a part changes later. */
function useEndedAt(msg: Message, streaming: boolean): number {
  const ended = useRef<number | null>(null);
  if (streaming) ended.current = null;
  else ended.current ??= msg.updatedAt;
  return ended.current ?? msg.updatedAt;
}

export const AgentTurn = memo(function AgentTurn({ msg, botName }: { msg: Message; botName: string; cwd?: string }) {
  // a "not read" mark draws nothing here: the message it belongs to says so itself (UserMessage's NotRead)
  if (unreadMark(msg)) return null;
  return <Reply msg={msg} botName={botName} />;
});

function Reply({ msg, botName }: { msg: Message; botName: string }) {
  const streaming = msg.status === 'streaming';
  const trail = useWorkTrail();
  const endAt = useEndedAt(msg, streaming);
  // the work trail's own line says the bot is working, so then there is no row to fold away
  const folding = useWorkingLeave(streaming) && !(trail && !msg.from);
  const bots = useStore((s) => s.bots);
  // a handed-over task's reply is from the bot that took it (`Message.from`), not the chat's own
  const botId = msg.from?.botId ?? useStore.getState().threads.find((x) => x.id === msg.threadId)?.botId;
  const look: Look = {
    streaming,
    newest: msg.parts.length - 1,
    botName,
    botId,
    botColor: bots.find((b) => b.id === botId)?.color,
    bots,
  };
  const finished = <FinishedReply msg={msg} look={look} endAt={endAt} />;
  // `data-quotable`: a selection in the reply can be quoted into your next message (QuoteSelection);
  // `data-image-gallery`: opening one of its pictures shows them all (imageGallery.ts)
  return (
    <div data-quotable data-image-gallery className="contents" onContextMenu={contextMenu(() => replyMenu(msg))}>
      {/* one trail for the reply's whole life, so it folds its work away when the reply is done */}
      {trail && !msg.from ? <WorkTrail msg={msg} endAt={endAt} /> : null}
      {streaming
        ? <StreamingReply msg={msg} look={look} trail={trail} />
        : msg.from ? <HandedOver from={msg.from}>{finished}</HandedOver> : finished}
      {folding && !streaming ? (
        <div className="chat-working-leave" aria-hidden>
          <div><WorkingRowFor msg={msg} /></div>
        </div>
      ) : null}
    </div>
  );
}
