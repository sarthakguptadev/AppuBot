// One agent reply, laid out flat (no bubble, no avatar); while it runs,
// a live "Working for 12s" header over live rows and a shimmering "Thinking" line; once settled, the work folds
// behind "Worked for 20s ˅" and the final answer reads below it, followed by the edited-files card and a footer
// (copy, time). A turn you watched holds its live layout for a beat, then folds its work away with the disclosure
// motion. In the answers-only chat view (settings.chatView, the default) none of the work shows: "Working for 12s"
// and what the bot asks or sends while it runs, then just its reply, set in a text-message bubble (`ReplyBubble`).
// The desktop always shows the answers view now; with Settings › Appearance › Chat shows: Everything, the bot's work
// reads as a trail above it (WorkTrail.tsx), and the reply under the trail stays exactly the same.
// Adapted from Synara (MIT; see THIRD_PARTY_NOTICES.md).
import { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ownThread, stripCitations, stripMarkdown, unreadMark, type Bot, type Message, type Part } from '@appubot/protocol';
import { BotAvatar, cn, contextMenu } from '../../components/ui';
import { replyMenuItems } from './chatMenus';
import { canDeleteMessages, deletable, deleteChatMessage } from './deleteMessage';
import { selectedQuote, sendQuote } from './QuoteSelection';
import { reactTo } from './Reactions';
import { AiStatus } from '../../components/rare/AiStatus';
import { syncAnimationsToTimelineOrigin } from '../../lib/animationTimelineSync';
import { ChangesCard } from './ChangesCard';
import { PagePart } from './PagePart';
import { useDeletedParts } from './deletedParts';
import { DISCLOSURE_CLEANUP_MS, DISCLOSURE_MS, DisclosureChevron, DisclosureRegion } from './Disclosure';
import { LiveElapsed } from './LiveTimer';
import { ChatMarkdown } from './Markdown';
import { FileTile, ImageBox, isPictureFile, type Picture } from './MediaParts';
import { VoiceNote } from '../voice/VoiceNote';
import { Notice, PlanChecklist } from './Notices';
import { FailureCard } from './FailureCard';
import { QuestionCard } from './QuestionCard';
import { FormCard } from './FormCard';
import { ReactionChip } from './Reactions';
import { MessageActions } from './MessageActions';
import { ThinkingRow, ThoughtRow, ToolGroupRow, ToolRow } from './ToolRow';
import {
  capOpenTools, chunkWork, answerOnly, formatTurnHeaderLabel, layoutTurn, liveAnswerParts, segmentFlow, turnFileChanges, turnHeader, type Chunk, type Indexed,
  botWorkKind, botWorkMood, formatDuration, isMemoryNoticePart, linkMentions, liveStepLabel, reactionBy, type BotMood, type BotWork,
} from '@appubot/chat-core';
import { useStore } from '../../lib/store';
import { call } from '../../lib/actions';
import { isLocalId } from '../../lib/outbox';
import { useMessagesTheme, useWorkTrail } from '../../lib/appearance';
import { WorkTrail } from './WorkTrail';
import { Bubble, type BubbleSpot } from './Bubble';
import { t, tn, useT } from '../../lib/i18n';
import { Trans } from '../../lib/Trans';
import { copyText } from './copyImage';

/** How long a turn that just ended keeps its live layout before folding. */
export const SETTLE_HOLD_MS = 180;
/** the working row stays under a reply that just came in this long, then folds away (index.css .chat-working-leave) */
export const WORKING_LINGER_MS = 500;
const WORKING_LEAVE_MS = 240;

interface Ctx {
  settled: boolean;
  interrupted: boolean;
  /** when the turn stopped streaming; a call still running then shows how long it ran */
  endedAt?: number;
  /** the live layout (streaming, or holding it for a beat after): open tool rows keep the newest */
  live: boolean;
  lastIndex: number;
  botName: string;
  /** the turn's bot (a form card switching its apps) */
  botId?: string;
  /** its colour (a voice note lights up in it while it plays) */
  botColor?: string;
  /** rows inside the folded "Worked for" region: spaced further apart, never capped */
  folded?: boolean;
  /** the answers-only chat view: reply text sits in a bubble */
  bubble?: boolean;
  /** a settled reply's hover actions for one of its bubbles (by part index, with that bubble's text) */
  bubbleActions?: (index: number, text: string) => ReactNode;
  /** where each reply bubble sits in its run of bubbles (by part index), for its corners */
  bubbleRun?: Map<number, BubbleSpot>;
  /** the Messages theme: when the reply ended, shown inside each of its bubbles (none while it streams) */
  stampAt?: number;
  /** the bots an @Name in its text may be (drawn as the bot's chip, as in a group: MentionChip) */
  mentions?: readonly Bot[];
}

/** A text message's corners (16px): bubbles of one run join like a messaging app's, the corners between them on the bot's side tightened to 4px. */
export const BUBBLE_CORNERS: Record<BubbleSpot, string> = {
  only: 'squircle rounded-[16px]',
  first: 'squircle rounded-[16px] rounded-es-[4px]',
  middle: 'squircle rounded-[16px] rounded-s-[4px]',
  last: 'squircle rounded-[16px] rounded-ss-[4px]',
};

/** The reply's text bubbles in order, each with its place in the run (the corners of a chat's grouped messages). */
function bubbleRun(list: Chunk[]): Map<number, BubbleSpot> {
  const texts = list.flatMap((c) => (c.kind === 'item' && c.item.part.type === 'text' && c.item.part.text.trim() ? [c.item.index] : []));
  return new Map(texts.map((i, k) => [i, texts.length === 1 ? 'only' : k === 0 ? 'first' : k === texts.length - 1 ? 'last' : 'middle']));
}

/**
 * The bot's bubble: an ink wash under a faint sheen at its top (index.css `.chat-bubble-reply`), no outline or shadow in
 * either scheme, a text message's padding (12 by 7 around 15px text) and a messaging app's width, 58% of the column (a table or code block may take more: index.css). A group room's bots wear
 * the same: features/groups/GroupView.tsx.
 */
export const REPLY_BUBBLE = 'chat-bubble-reply w-fit max-w-[58%] min-w-9 bg-agent-bubble px-3 py-[7px]';

/**
 * The bot's reply as a text message (answers-only view): a left-aligned bubble sized to its text, the user bubble's
 * shape and type on the bot's own fill. Wide code and tables take the bubble's full width and scroll inside it.
 */
/** A reply's row in the chat (Transcript.tsx Row): `mounted` once it has been drawn, and the bubbles it has shown (by part index). */
export const ArrivingTurn = createContext<{ mounted: boolean; shown: Set<number>; rise?: () => void } | null>(null);

function ReplyBubble({ children, actions, spot = 'only', at, index }: { children: ReactNode; actions?: ReactNode; spot?: BubbleSpot; at?: number; index: number }) {
  const themed = useMessagesTheme();
  // a bubble that comes after its row was drawn (the reply landing as the bot finishes, or a message it sends along
  // the way) springs in once (index.css .chat-reply); the same bubble drawn again once the reply settles doesn't
  const turn = useContext(ArrivingTurn);
  const [enter] = useState(() => !!turn?.mounted && !turn.shown.has(index));
  useEffect(() => { turn?.shown.add(index); }, [turn, index]);
  // the chat springs up to it as it lands
  useLayoutEffect(() => { if (enter) turn?.rise?.(); }, [enter, turn]);
  // each bubble with its own hover actions on its right, centred on it
  return (
    <div className={cn('group/msg flex min-w-0 items-center justify-start gap-1.5', enter && 'chat-reply')}>
      {themed ? (
        // the theme's bubble: the run's last one carries the tail, a settled one its time
        <Bubble side="in" spot={spot} at={at} className="w-fit max-w-[88%]">{children}</Bubble>
      ) : (
        <div className={cn(REPLY_BUBBLE, BUBBLE_CORNERS[spot])}>
          {children}
        </div>
      )}
      {actions}
    </div>
  );
}

function Block({ item, ctx }: { item: Indexed; ctx: Ctx }): ReactNode {
  const { part, index } = item;
  const isLast = !ctx.settled && index === ctx.lastIndex;
  switch (part.type) {
    case 'text': {
      if (!part.text.trim()) return null;
      const text = ctx.mentions ? linkMentions(part.text, ctx.mentions) : part.text;
      return ctx.bubble
        ? <ReplyBubble spot={ctx.bubbleRun?.get(index)} at={ctx.stampAt} index={index} actions={ctx.bubbleActions?.(index, part.text)}><ChatMarkdown text={text} streaming={isLast} /></ReplyBubble>
        : <ChatMarkdown text={text} streaming={isLast} />;
    }
    case 'thought': return <ThoughtRow text={part.text} />;
    case 'tool_call': return <ToolRow part={part} settled={ctx.settled} interrupted={ctx.interrupted} endedAt={ctx.endedAt} />;
    case 'file': return <FileTile file={part.file} />;
    case 'page': return <PagePart part={part} />;
    // a bubble as wide as its player, like the user's own voice messages (not stretched across the turn)
    case 'voice': return <VoiceNote part={part} color={ctx.botColor} className="self-start" />;
    case 'plan': return <PlanChecklist part={part} live={!ctx.settled} />;
    case 'question': return part.form ? <FormCard part={part} botName={ctx.botName} botId={ctx.botId} botColor={ctx.botColor} expired={ctx.settled} /> : <QuestionCard part={part} botName={ctx.botName} botColor={ctx.botColor} expired={ctx.settled} />;
    case 'system': return isMemoryNoticePart(part) ? null : <Notice part={part} />;
    default: return null;
  }
}

/** a picture the turn shows as itself: an image, or a file that is one */
function pictureOf(part: Part): Picture | undefined {
  if (part.type === 'image') return part.data || part.url ? { part } : undefined;
  return part.type === 'file' && isPictureFile(part.file) ? { file: part.file } : undefined;
}

/** Parts in order; consecutive pictures share one box. */
function blocks(items: Indexed[], ctx: Ctx): ReactNode[] {
  const out: ReactNode[] = [];
  for (let k = 0; k < items.length; k++) {
    const item = items[k]!;
    const first = pictureOf(item.part);
    if (first) {
      const run: Picture[] = [first];
      let next: Picture | undefined;
      while (k + 1 < items.length && (next = pictureOf(items[k + 1]!.part))) { run.push(next); k++; }
      out.push(<ImageBox key={`img${item.index}`} pictures={run} />);
    } else if (item.part.type === 'image') {
      continue;
    } else {
      out.push(<Block key={item.index} item={item} ctx={ctx} />);
    }
  }
  return out;
}

/**
 * A reply read aloud (the bot's `send_voice`, or the reply spoken for a voice message) leads its turn, the way a voice
 * note comes before the words under it; it may be all the turn says.
 */
export function voiceFirst(list: Indexed[]): Indexed[] {
  const voice = list.filter((x) => x.part.type === 'voice' && x.part.kind === 'reply');
  return voice.length ? [...voice, ...list.filter((x) => !voice.includes(x))] : list;
}

const chunkKey = (c: Chunk) => (c.kind === 'group' ? `g${c.id}` : `i${c.item.index}`);

function chunkRow(c: Chunk, ctx: Ctx, liveTail: boolean): ReactNode {
  if (c.kind === 'item') return <Block key={chunkKey(c)} item={c.item} ctx={ctx} />;
  return (
    <ToolGroupRow
      key={chunkKey(c)}
      tools={c.tools.map((t) => t.part)}
      settled={ctx.settled}
      liveTail={liveTail}
      interrupted={ctx.interrupted}
      endedAt={ctx.endedAt}
      folded={ctx.folded}
    />
  );
}

/** The folded work of a settled turn, in order. */
function foldedRows(list: Chunk[], ctx: Ctx): ReactNode[] {
  return list.map((c) => chunkRow(c, ctx, false));
}

/** Work rows under (or above) a stretch of text; past four open calls the rest hide behind "+N more tool calls". */
function WorkBlock({ list, ctx, tail, className }: { list: Chunk[]; ctx: Ctx; tail: boolean; className?: string }) {
  useT();
  const [expanded, setExpanded] = useState(false);
  const cap = capOpenTools(list, { expanded, keep: ctx.live ? 'last' : 'first' });
  const last = list[list.length - 1];
  return (
    <div className={className}>
      {/* a live turn's work is its own work row (space-y-0.5); a settled answer's inline tools sit tighter */}
      <div className={ctx.live ? 'space-y-0.5' : 'space-y-px'}>{cap.chunks.map((c) => chunkRow(c, ctx, tail && c === last))}</div>
      {cap.hidden ? (
        <div className="py-0.5">
          <button type="button" onClick={() => setExpanded((e) => !e)} className="text-copy text-muted hover:text-fg">
            {expanded ? t('chat.turn.showLess') : tn('chat.turn.moreToolCalls', cap.hidden)}
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Text and cards with their work between them, one assistant row per segment. */
function Flow({ list, ctx }: { list: Chunk[]; ctx: Ctx }) {
  const segs = useMemo(() => segmentFlow(list), [list]);
  return (
    <>
      {segs.map((s, k) => {
        const last = k === segs.length - 1;
        // segments only ever append, so position is a stable key (a run turning into a group must not remount text)
        return (
          // bubbles (the answers view) sit close together, like a chat's messages from one side
          <div key={k} className={cn('min-w-0', ctx.bubble ? 'py-0' : 'py-0.5', !last && (ctx.bubble ? 'mb-1' : ctx.live ? 'mb-1' : 'mb-2'))}>
            {s.lead.length ? <WorkBlock list={s.lead} ctx={ctx} tail={last && !s.content.length} className="mb-1.5" /> : null}
            {s.content.length ? <div className={cn('flex flex-col', ctx.bubble ? 'gap-1' : 'gap-2')}>{blocks(s.content, ctx)}</div> : null}
            {s.inline.length ? <WorkBlock list={s.inline} ctx={ctx} tail={last} className="mt-1.5" /> : null}
          </div>
        );
      })}
    </>
  );
}

/** "Working for 12s" over a hairline: the counting-up twin of a settled turn's header. */
function WorkingHeader({ since }: { since: number }) {
  useT();
  return (
    <div className="mb-2">
      <div className="-ms-0.5 pb-2 text-copy text-muted">
        <Trans k="chat.turn.workingFor" params={{ time: <span className="tabular-nums"><LiveElapsed since={since} /></span> }} />
      </div>
      <div aria-hidden className="h-px w-full bg-border" />
    </div>
  );
}

/**
 * The answers-only view's live turn: the bot itself at work (its avatar's working motion, or hopping when it needs
 * you) and how long it has been at it, like a messaging app's typing indicator. A memo: the reply streaming in above
 * it doesn't draw it again.
 */
const workingStates = () => ({
  working: { label: t('chat.turn.working'), active: true },
  'needs-you': { label: t('chat.turn.waitingForYou'), active: false },
});

/**
 * The working row of the answers view, on Rare UI's status line: the bot's avatar, what it is doing in plain words,
 * shimmering ("Reading report.md", "Using Gmail", "Typing…" once the reply comes in; chat-core's `liveStepLabel`), and
 * how long. It says "Working" from the moment you send, before the bot's first step (the owner, 2026-11-27: an avatar
 * alone with a bare clock read as nothing happening). It names no tool and shows no command (the owner's call, 2026-11-15, on
 * seeing "Running nohup google-chrome --no-…" beside it): a step with no plain words for it says "Working".
 */
const BotWorkingRow = memo(function BotWorkingRow({ threadId, since, botId, step, mood, work }: {
  threadId: string; since: number;
  /** what its avatar shows the bot doing (chat-core botWorkMood); unknown: `working` */
  mood?: BotMood;
  /** on a tool step, what it is about (chat-core botWorkKind) */
  work?: BotWork;
  /** another bot working on a task handed to it from this chat (`Message.from`): it waits for you in its own chat */
  botId?: string;
  /** what the bot is doing now, in plain words */
  step?: string;
}) {
  useT();
  const thread = useStore((s) => s.threads.find((t) => t.id === threadId));
  const bot = useStore((s) => s.bots.find((b) => b.id === (botId ?? thread?.botId)));
  const WORKING_STATES = workingStates();
  const needsYou = useStore((s) => (botId ? s.threads.some((t) => t.botId === botId && ownThread(t) && t.status === 'waiting') : thread?.status === 'waiting'));
  const label = needsYou ? (botId && bot ? t('chat.turn.botWaiting', { name: bot.name }) : WORKING_STATES['needs-you'].label)
    : botId && bot ? t('chat.turn.botWorking', { name: bot.name }) : (step ?? WORKING_STATES.working.label);
  return (
    <AiStatus
      ref={syncAnimationsToTimelineOrigin}
      className="py-1"
      state={needsYou ? 'needs-you' : 'working'}
      states={WORKING_STATES}
      label={label}
      icon={<BotAvatar bot={bot} size={26} mood={needsYou ? 'needs-you' : mood ?? 'working'} work={work} />}
      iconSize={26}
      time={<LiveElapsed since={since} />}
    />
  );
});

/** True for a moment after a turn stops streaming: the working row lingers under the reply, then folds away. */
export function useWorkingLeave(streaming: boolean): boolean {
  const [leaving, setLeaving] = useState(false);
  const was = useRef(streaming);
  useEffect(() => {
    const ended = was.current && !streaming;
    was.current = streaming;
    if (!ended) { if (streaming) setLeaving(false); return; }
    setLeaving(true);
    const timer = setTimeout(() => setLeaving(false), WORKING_LINGER_MS + WORKING_LEAVE_MS);
    return () => clearTimeout(timer);
  }, [streaming]);
  return leaving;
}

function LiveTurn({ msg, ctx, ended, answers, trail }: { msg: Message; ctx: Ctx; ended: boolean; answers: boolean; trail: boolean }) {
  const deleted = useDeletedParts(msg);
  const list = useMemo(() => chunkWork((answers ? voiceFirst(liveAnswerParts(msg.parts)) : msg.parts.map((part, index) => ({ part, index }))).filter((x) => !deleted.has(x.index))), [msg.parts, answers, deleted]);
  // the Messages theme: the bubbles so far are one run, its newest carrying the tail
  const themed = useMessagesTheme();
  const run = useMemo(() => (themed && answers ? bubbleRun(list) : undefined), [themed, answers, list]);
  const step = useMemo(() => (answers && !msg.from ? liveStepLabel(msg.parts) : undefined), [answers, msg.from, msg.parts]);
  const mood = useMemo(() => (msg.from ? undefined : botWorkMood(msg.parts)), [msg.from, msg.parts]);
  const work = useMemo(() => (msg.from ? undefined : botWorkKind(msg.parts)), [msg.from, msg.parts]);
  return (
    <div className="flex flex-col">
      {ended || answers ? null : <WorkingHeader since={msg.createdAt} />}
      {list.length ? <div className="pb-1"><Flow list={list} ctx={run ? { ...ctx, bubbleRun: run } : ctx} /></div> : null}
      {/* with the work trail on, its status line above says the bot is working */}
      {ended || (answers && trail && !msg.from) ? null : answers ? <BotWorkingRow threadId={msg.threadId} since={msg.createdAt} botId={msg.from?.botId} step={step} mood={mood} work={work} /> : <ThinkingRow />}
      {ended || msg.from || isLocalId(msg.id) ? null : <QuietNotice msg={msg} />}
    </div>
  );
}

/** Under a reply that was stopped: a quiet line, in the chat's own small type. */
function StoppedLine() {
  useT();
  return (
    <div className="flex h-6 items-center gap-1 ps-0.5 text-tiny text-muted">
      <span aria-hidden className="block size-2 rounded-[2px] bg-current opacity-70" />{t('chat.turn.stopped')}
    </div>
  );
}

/** a reply that has said nothing new for this long, with no step of its own still running, says so under its working row */
export const QUIET_TURN_MS = 5 * 60_000;
/** when each reply last changed, as seen here (its parts, by identity): kept across the chat closing and opening */
const lastChange = new Map<string, { parts: readonly Part[]; at: number }>();

/** How long a streaming reply has gone without a word, or null while that isn't long, or a step of its own still runs. */
export function quietFor(parts: readonly Part[], since: number, now: number, waitingOnYou: boolean): number | null {
  if (waitingOnYou) return null;
  const last = parts[parts.length - 1];
  // a command or tool still running (a long build, a download) is work, not silence
  if (last?.type === 'tool_call' && (last.status === 'pending' || last.status === 'in_progress')) return null;
  const quiet = now - since;
  return quiet >= QUIET_TURN_MS ? quiet : null;
}

/** Under the working row of a reply gone quiet: how long, and Stop. */
function QuietNotice({ msg }: { msg: Message }) {
  useT();
  const waitingOnYou = useStore((s) => s.threads.find((x) => x.id === msg.threadId)?.status === 'waiting');
  const seen = lastChange.get(msg.id);
  if (!seen || seen.parts !== msg.parts) lastChange.set(msg.id, { parts: msg.parts, at: Date.now() });
  const since = lastChange.get(msg.id)!.at;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => () => { if (useStore.getState().convo[msg.threadId]?.byId[msg.id]?.status !== 'streaming') lastChange.delete(msg.id); }, [msg.id, msg.threadId]);
  const quiet = quietFor(msg.parts, since, Math.max(now, since), waitingOnYou);
  if (quiet === null) return null;
  return (
    <div role="status" className="flex h-6 items-center gap-2 ps-0.5 text-tiny text-muted">
      <span>{t('chat.turn.quiet', { time: formatDuration(Math.floor(quiet / 60_000) * 60_000) })}</span>
      <button type="button" className="font-medium text-fg-2 underline-offset-2 hover:underline" onClick={() => void call('chat.cancel', { threadId: msg.threadId }, { errorTitle: t('composer.stopFailed') })}>{t('composer.stop')}</button>
    </div>
  );
}

type FoldPhase = 'none' | 'open' | 'closing';

function SettledTurn({ msg, ctx, cwd, endAt, fold, answers, trail }: { msg: Message; ctx: Ctx; cwd?: string; endAt: number; fold: FoldPhase; answers: boolean; trail: boolean }) {
  const L = useMemo(() => layoutTurn(msg.parts), [msg.parts]);
  const work = useMemo(() => chunkWork(L.work), [L.work]);
  // a failed turn's own error note isn't a red line in the reply: the failure card under it says it, with its fixes
  const failed = msg.status === 'error';
  const deleted = useDeletedParts(msg);
  const answer = useMemo(() => chunkWork(voiceFirst((answers ? answerOnly(L) : [...L.pinned, ...L.answer]).filter((x) => !deleted.has(x.index) && !(failed && x.part.type === 'system' && x.part.level === 'error')))), [L, answers, failed, deleted]);
  const changes = useMemo(() => turnFileChanges(msg.parts), [msg.parts]);
  const [open, setOpen] = useState(false);
  useT();
  const themed = useMessagesTheme();
  const header = turnHeader(msg, endAt);
  const label = formatTurnHeaderLabel(header);
  const answerText = L.answer.map((x) => (x.part.type === 'text' ? x.part.text : '')).filter((t) => t.trim()).join('\n\n');
  const folded = { ...ctx, folded: true };
  const remove = canDeleteMessages() && deletable(msg) ? () => deleteChatMessage(msg) : undefined;

  return (
    <div className={cn('group/turn flex flex-col', answers ? 'pb-3.5' : 'pb-2')}>
      {fold !== 'none' && L.hasWork && !open ? (
        // the work as it read live, closing above the new header so the turn doesn't jump shut in one frame
        <div aria-hidden inert className="pointer-events-none mb-3 select-none">
          <DisclosureRegion open={fold === 'open'} className="space-y-1.5 pb-2.5">{foldedRows(work, folded)}</DisclosureRegion>
        </div>
      ) : null}
      {L.hasWork && !answers ? (
        <div className="mb-3">
          <div className="-ms-0.5 pb-2 text-copy text-muted">
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="inline-flex min-w-0 items-center text-start hover:text-fg">
              <span className="inline-flex min-w-0 items-center gap-1">
                <span>{label}</span>
                <DisclosureChevron open={open} className="text-muted/70" />
              </span>
            </button>
          </div>
          <DisclosureRegion open={open} className="mb-2.5 space-y-1.5">{foldedRows(work, folded)}</DisclosureRegion>
          <div aria-hidden className="h-px w-full bg-border" />
        </div>
      ) : null}
      {answer.length && answers ? (
        // its bubbles, each with its own actions on its right (copy copies that bubble; react reacts to the reply)
        <Flow
          list={answer}
          ctx={{ ...ctx, stampAt: endAt, bubbleRun: bubbleRun(answer), bubbleActions: (_i, text) => <MessageActions text={text} msg={msg} at={endAt} side="right" replied onDelete={remove} /> }}
        />
      ) : answer.length ? <Flow list={answer} ctx={ctx} /> : null}
      {/* what went wrong and what fixes it, as a card (never a red line): FailureCard.tsx */}
      {failed ? <div className={answer.length ? 'mt-1.5' : undefined}><FailureCard msg={msg} botName={ctx.botName} /></div> : null}
      {/* a reply stopped part way (or before it said anything) says so, so it never reads as a finished answer */}
      {msg.status === 'cancelled' && answers ? <StoppedLine /> : null}
      {changes.length && !answers ? <ChangesCard files={changes} cwd={cwd} /> : null}
      {/* your reaction stays visible under the reply; click it to take it back */}
      {reactionBy(msg, 'user') ? <div className={themed && answers ? 'chat-reaction-row chat-reaction-row--in' : 'mt-1'}><ReactionChip msg={msg} by="user" /></div> : null}
      {answerText && !answers ? (
        // the full view: the same actions under the turn, shown while it is hovered; the first pulls left by its own
        // inset so its glyph lines up with the text
        <div className="msg-foot group/msg mt-0.5 flex h-6 items-center [&>div>*:first-child]:-ms-[0.4375em]">
          <MessageActions text={answerText} msg={msg} at={endAt} side="right" replied onDelete={remove} className="mb-0 self-center group-hover/turn:opacity-100" />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Another bot's answer to a task handed to it from this chat (`@Name`, chat-core handoff.ts): its picture beside it and
 * its name (in its colour) over it, as a bot's message in a group room (GroupView's RoomMessage); the chat's own bot
 * wears neither. A bot that's gone keeps its name.
 */
function HandoffAnswer({ from, children }: { from: NonNullable<Message['from']>; children: ReactNode }) {
  const bot = useStore((s) => s.bots.find((b) => b.id === from.botId));
  return (
    <div className="flex items-start gap-2">
      <span className="w-[28px] shrink-0"><BotAvatar bot={bot} size={28} still /></span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="mb-1 max-w-full truncate ps-1 text-note font-medium" style={{ color: bot ? `color-mix(in srgb, ${bot.color} 82%, var(--ab-fg))` : undefined }}>{from.name}</div>
        {children}
      </div>
    </div>
  );
}

type Phase = 'live' | 'hold' | FoldPhase;

/**
 * live → (ends) hold: the live layout stays for SETTLE_HOLD_MS without its header and Thinking line → open: the
 * settled turn mounts with a copy of its work still open → closing (next frame): the copy folds away → none.
 * A turn that was never seen streaming starts settled.
 */
function useSettlePhase(streaming: boolean): Phase {
  const [phase, setPhase] = useState<Phase>(streaming ? 'live' : 'none');
  if (streaming && phase !== 'live') setPhase('live');
  else if (!streaming && phase === 'live') setPhase('hold');
  useEffect(() => {
    if (phase === 'hold') {
      const t = setTimeout(() => setPhase('open'), SETTLE_HOLD_MS);
      return () => clearTimeout(t);
    }
    if (phase === 'open') {
      const raf = requestAnimationFrame(() => setPhase('closing'));
      return () => cancelAnimationFrame(raf);
    }
    if (phase === 'closing') {
      const t = setTimeout(() => setPhase('none'), DISCLOSURE_MS + DISCLOSURE_CLEANUP_MS);
      return () => clearTimeout(t);
    }
  }, [phase]);
  return phase;
}

/** A reply's right-click (chatMenus.ts): its words copied as text or as Markdown, Quote for a selection, React ›. */
function replyMenu(msg: Message) {
  const remove = canDeleteMessages() && deletable(msg) ? () => deleteChatMessage(msg) : undefined;
  const markdown = stripCitations(layoutTurn(msg.parts).answer.map((x) => (x.part.type === 'text' ? x.part.text : '')).filter((s) => s.trim()).join('\n\n'));
  const quote = selectedQuote(msg.threadId);
  return replyMenuItems({
    text: !!markdown.trim(),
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

export const AgentTurn = memo(function AgentTurn({ msg, botName, cwd }: { msg: Message; botName: string; cwd?: string }) {
  // the mark of a message the bot never read draws nothing here: that message says so itself (UserMessage's NotRead)
  if (unreadMark(msg)) return null;
  return <Turn msg={msg} botName={botName} cwd={cwd} />;
});

function Turn({ msg, botName, cwd }: { msg: Message; botName: string; cwd?: string }) {
  const streaming = msg.status === 'streaming';
  // the answers view, always: `settings.chatView`'s "everything" layout is no longer the desktop's (its switch was
  // hidden and the store moves it back to answers); the bot's work shows as the trail above the reply instead
  const answers = true;
  const trail = useWorkTrail();
  const settle = useSettlePhase(streaming);
  // answers only: nothing folds away, so the reply shows the moment the turn ends
  const phase: Phase = answers ? (streaming ? 'live' : 'none') : settle;
  // the end is when streaming stopped; later updatedAt bumps (a part touched after the fact) don't stretch it
  const endRef = useRef<number | null>(null);
  if (streaming) endRef.current = null;
  else endRef.current ??= msg.updatedAt;
  const endAt = endRef.current ?? msg.updatedAt;
  const live = phase === 'live' || phase === 'hold';
  // with the work trail on, its status line says the bot is working, and there is no row to leave
  const leaving = useWorkingLeave(streaming) && answers && !(trail && !msg.from);
  // a hand-off's answer is the bot's that gave it (`Message.from`), not the chat's own bot's
  const botId = msg.from?.botId ?? useStore.getState().threads.find((t) => t.id === msg.threadId)?.botId;
  const bots = useStore((s) => s.bots);
  const ctx: Ctx = {
    settled: !streaming,
    interrupted: msg.status === 'cancelled' || msg.status === 'error',
    endedAt: streaming ? undefined : endAt,
    live,
    lastIndex: msg.parts.length - 1,
    botName,
    botId,
    botColor: useStore.getState().bots.find((b) => b.id === botId)?.color,
    bubble: answers,
    mentions: bots,
  };
  // `data-quotable`: text selected in a reply can be quoted into the next message (QuoteSelection);
  // `data-image-gallery`: opening one of its images shows them all (imageGallery.ts)
  return (
    <div data-quotable data-image-gallery className="contents" onContextMenu={contextMenu(() => replyMenu(msg))}>
      {/* one trail across the turn's live and settled layouts, so it folds its work away as the turn ends */}
      {trail && !msg.from ? <WorkTrail msg={msg} endAt={endAt} /> : null}
      {live
        ? <LiveTurn msg={msg} ctx={ctx} ended={phase === 'hold'} answers={answers} trail={trail} />
        : msg.from ? (
          <HandoffAnswer from={msg.from}>
            <SettledTurn msg={msg} ctx={ctx} cwd={cwd} endAt={endAt} fold="none" answers={answers} trail={trail} />
          </HandoffAnswer>
        ) : <SettledTurn msg={msg} ctx={ctx} cwd={cwd} endAt={endAt} fold={answers ? 'none' : phase as FoldPhase} answers={answers} trail={trail} />}
      {leaving && !live ? (
        <div className="chat-working-leave" aria-hidden>
          <div><BotWorkingRow threadId={msg.threadId} since={msg.createdAt} botId={msg.from?.botId} step={msg.from ? undefined : liveStepLabel(msg.parts)} mood={msg.from ? undefined : botWorkMood(msg.parts)} work={msg.from ? undefined : botWorkKind(msg.parts)} /></div>
        </div>
      ) : null}
    </div>
  );
}
