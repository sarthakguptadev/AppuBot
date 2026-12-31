// The chat column: one thread of a bot, its whole history in order. It
// follows the end while new content streams in until you scroll away yourself (only wheel, touch, drag and keys
// detach it; growing content never does), offers a round "scroll to bottom" arrow while detached, renders the newest
// messages and pages older ones in as you scroll up without moving what you are reading. Separators mark
// where a sitting resumes (the first message, a new day, a gap of 4 hours); times also live in each message's footer.
// A routine's prompt is one line, and its runs with nothing to say fold into one (chat-core `foldRoutineRuns`).
// Adapted from Synara (MIT; see THIRD_PARTY_NOTICES.md).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { unreadMark, type Message } from '@appubot/protocol';
import { conversationSeparators, foldRoutineRuns, isMemoryNotice, isOldThreadLine, wroteSince, routineOf, waitingSends, type TranscriptItem } from '@appubot/chat-core';
import { ArrowDown, ArrowUp } from '../../components/ui/icons';
import { Button, ChatSkeleton, Icon, Spinner, cn } from '../../components/ui';
import { rpc } from '../../lib/gateway';
import { connectionDropped, loadConversation } from '../../lib/actions';
import { getState, mergeConversation, pushToast, rowKeyOf, ui, useStore } from '../../lib/store';
import { markOnce } from '../../lib/perfMarks';
import { useHeldFor } from '../../lib/connectionQuiet';
import { filesDeleted, useDeletedFiles } from '../../lib/deletedFiles';
import { useChatBackgroundOn, useMessagesTheme, useWorkTrail } from '../../lib/appearance';
import { useRemoteComputer } from '../cloud/remoteFiles';
import { emptied } from './deletedParts';
import { AgentTurn, ArrivingTurn } from './AgentTurn';
import { UserMessage } from './UserMessage';
import type { BubbleSpot } from './Bubble';
import { sentRuns } from './sentRuns';
import { ScrollRail } from './ScrollRail';
import { SponsoredCard } from './SponsoredCard';
import { repliesFrom, unreadPlace } from './unreadAbove';
import { t, tn, useT } from '../../lib/i18n';

/** rows rendered at first (a few screens: opening a long chat draws only these); scrolling up draws more of what is
 * loaded, `GROW` at a time, then loads older pages */
const WINDOW = 30;

/** Chat search's requests to the transcript (window event `FIND_EVENT`). */
export interface FindRequest {
  threadId: string; all?: boolean; detach?: boolean;
  /** the next older page, drawn with everything loaded: told how many messages came (0: none, or it failed) */
  older?: (count: number) => void;
}
export const FIND_EVENT = 'appubot:transcript-find';
/** A message to show, from search across every chat (window event `JUMP_EVENT`): drawn and scrolled to. */
export interface JumpRequest { threadId: string; messageId: string }
export const JUMP_EVENT = 'appubot:transcript-jump';
const PAGE = 100;
/**
 * Older rows drawn per step while scrolling up: small enough that one step (its markdown parsed, its rows laid out)
 * fits a frame (100 at a time dropped 4-6 frames on the way up a 600-message chat; bench/scroll.mjs).
 */
const GROW = 30;
/** start loading older messages this far before the top comes into view */
const PRELOAD_PX = 800;
const EMPTY: string[] = [];
/** how far back from the chat's end a message still waiting for the bot can be: the reply being written and what was sent after it */
const WAITING_TAIL = 12;

/** A message you just sent from this Mac: the chat springs up to it. */
const isLocalSend = (m: Message | undefined) => m?.role === 'user' && m.via === 'desktop';

/** Where the conversation resumes: a quiet centred date and time, words alone (the hairlines either side went on 2026-11-17). */
export function Separator({ label }: { label: string }) {
  return (
    <div role="separator" aria-label={label} className="chat-separator mt-4 mb-3 flex items-center justify-center px-1 first:mt-0">
      <span className="shrink-0 text-ui text-muted tabular-nums dark:text-[#a8a8a8]">{label}</span>
    </div>
  );
}

/** a short wavy line either side of NEW */
function Squiggle() {
  return (
    <svg aria-hidden width="56" height="8" viewBox="0 0 56 8" className="chat-new-line shrink-0 text-accent/60" fill="none">
      <path d="M1 4 Q 4.5 0.5 8 4 T 15 4 T 22 4 T 29 4 T 36 4 T 43 4 T 50 4 T 55 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/**
 * Where the replies you haven't seen begin: NEW in the accent (the bot's colour), centred, with a short wavy line
 * either side. It stays while the chat is open and is gone the next time it opens (lib/store.ts `unread`). As it comes, the
 * word settles in and its wavy lines draw outward from it (index.css `chat-new-*`).
 */
export function NewDivider() {
  useT();
  return (
    <div role="separator" aria-label={t('chat.transcript.new')} className="chat-new mt-3 mb-3 flex items-center justify-center gap-2.5 px-1">
      <Squiggle />
      <span className="chat-new-word shrink-0 text-tiny font-medium tracking-[.08em] text-accent-strong uppercase">{t('chat.transcript.new')}</span>
      <Squiggle />
    </div>
  );
}

/**
 * The row of a first message the bot is still writing, and that message's own once it lands: one row, so nothing moves or
 * starts over. Where a finished hello lands first (the cloud's), the row stays at work under it and is the next reply's.
 */
const OPENING_ROW = 'local:opening';
const OPENING: TranscriptItem = { kind: 'message', key: OPENING_ROW, id: OPENING_ROW, index: 0 };
/** a hello with nothing after it for this long is all there is */
const HELLO_ALONE_MS = 400;

const Row = memo(function Row({ threadId, id, botName, cwd, separator, spot = null, isNew = false, arriving = false, notRead = false, onRise, since }: {
  threadId: string; id: string; botName: string; cwd?: string; separator: string | null;
  /** a reply's bubble landing under the chat's end: the chat springs up to it */
  onRise?: () => void;
  /** a message of yours the bot never read (a Stop dropped it, or it was taken back) */
  notRead?: boolean;
  /** a message of yours: where it sits in a run of them (the run's bubbles sit 2px apart) */
  spot?: BubbleSpot | null;
  /** the first reply you hadn't seen when the chat opened: the NEW line goes above it */
  isNew?: boolean;
  /** a message that turned up while the chat is open (not one it opened with or paged in): it eases in (index.css) */
  arriving?: boolean;
  /** the chat's first message, written by the bot: when it was first shown at work on it, which its time counts from */
  since?: number;
}) {
  const kept = useStore((s) => s.convo[threadId]?.byId[id]);
  const msg = useMemo((): Message | undefined => {
    if (since === undefined) return kept;
    if (!kept) return { id, threadId, role: 'agent', parts: [], status: 'streaming', via: 'desktop', createdAt: since, updatedAt: since };
    return kept.status === 'streaming' ? { ...kept, createdAt: since } : kept;
  }, [kept, since, id, threadId]);
  const [enter] = useState(arriving);
  // a reply's bubbles that come after its row is first drawn spring in as they come (AgentTurn.tsx ReplyBubble)
  const [turn] = useState(() => ({ mounted: false, shown: new Set<number>(), rise: onRise }));
  useEffect(() => { turn.mounted = true; }, [turn]);
  // a message of yours the bot hasn't read yet because it is still on the job before it (only the chat's last few can be)
  const waiting = useStore((s) => {
    const c = s.convo[threadId];
    const tail = c?.ids.slice(-WAITING_TAIL);
    return !!c && !!tail?.includes(id) && c.byId[id]?.role === 'user' && waitingSends(tail.flatMap((x) => c.byId[x] ?? [])).includes(id);
  });
  if (!msg) return null;
  // a row runs edge to edge of the chat's column, so bubbles line up with the composer under them; a sent message pb-3.5,
  // the same gap a settled reply leaves under itself in the answers view, so the chat changes sides at one even step
  // (bubbles of one side sit 4px apart)
  return (
    <>
      {separator ? <Separator label={separator} /> : null}
      {isNew ? <NewDivider /> : null}
      <div data-message-id={id} className={cn('flex flex-col', msg.role === 'user' && (spot === 'first' || spot === 'middle' ? 'pb-0.5' : 'pb-3.5'), enter && (msg.role === 'user' ? 'chat-sent' : 'chat-reply'))}>
        {msg.role === 'agent' ? <ArrivingTurn.Provider value={turn}><AgentTurn msg={msg} botName={botName} cwd={cwd} /></ArrivingTurn.Provider>
          : msg.via === 'routine' ? null : <UserMessage msg={msg} botName={botName} waiting={waiting} notRead={notRead} spot={spot ?? undefined} />}
      </div>
    </>
  );
});

/**
 * The rows for the messages on screen: each as itself, a routine's runs with nothing to say folded into one. Read from
 * the store as a short signature (the rows' keys, a fold's size and name), so a reply streaming in re-renders the list
 * only when the folding changes; the folds themselves are worked out again from the store then.
 */
function foldItems(threadId: string, visible: readonly string[], separators: readonly (string | null)[]): TranscriptItem[] {
  const byId = getState().convo[threadId]?.byId ?? {};
  const list = visible.map((id) => byId[id]).filter((m): m is Message => !!m);
  // (a message not in the store yet: no folding this time round)
  if (list.length !== visible.length || !list.some((m) => routineOf(m))) return visible.map((id, index) => ({ kind: 'message', key: rowKeyOf(id), id, index }));
  return foldRoutineRuns(list, { keyOf: rowKeyOf, separators });
}
const foldSignature = (items: readonly TranscriptItem[]) => items.map((x) => (x.kind === 'message' ? x.key : `${x.key}#${x.ids.length}#${x.routine.name}`)).join('|');

const finishedCount = (c: { ids: readonly string[]; byId: Record<string, Message | undefined> } | undefined): number => {
  let n = 0;
  if (c) for (const id of c.ids) if (c.byId[id]?.role === 'agent' && c.byId[id]?.status === 'complete') n++;
  return n;
};

/** the bot's replies among `ids` that have finished */
function finishedReplies(threadId: string, ids: readonly string[]): Set<string> {
  const byId = getState().convo[threadId]?.byId ?? {};
  return new Set(ids.filter((id) => byId[id]?.role === 'agent' && byId[id]?.status === 'complete'));
}

/** Distance from the end that still counts as "at the end": following resumes within a pixel. */
const AT_END_PX = 1;
/** The arrow appears once you've been away from the end this long (debounced, so a flick doesn't flash it). */
const SHOW_JUMP_DELAY_MS = 150;
/** Scroll events this soon after our own scrollTo are layout, not the reader. */
const PROGRAMMATIC_SCROLL_MS = 200;
/** the chat moving up under a message you just sent: the spring's length (index.css --ease-spring) */
export const SEND_RISE_MS = 330;
let springCurve: string | undefined;
const spring = () => (springCurve ||= getComputedStyle(document.documentElement).getPropertyValue('--ease-spring').trim() || 'cubic-bezier(0.23, 1, 0.32, 1)');
/** how far a rising row is still below its place (its `translate`, which leaves a bubble's own entrance on `transform` be) */
const offsetY = (el: HTMLElement) => parseFloat(getComputedStyle(el).translate.split(' ')[1] ?? '') || 0;
/** the glide to a message picked on the scroll rail */
export const RAIL_GLIDE_MS = 320;

const stopFrame = (frame: { current: number | null }) => { if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; } };
const distanceFromEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;
const nearEnd = (el: HTMLElement, px = AT_END_PX) => distanceFromEnd(el) <= px;
/** where each chat was being read when it left the screen, away from its end: the first row showing, how far down the view it stood, and how many rows were drawn */
const leftAt = new Map<string, { id: string; top: number; limit: number }>();
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];

/** the working row put under a message as it was sent: on hold at a usage limit (HeldBar.tsx), nothing works on it yet */
export const waitsForTurn = (m: Message): boolean => m.role === 'agent' && m.status === 'streaming' && !m.parts.length;

export function Transcript({ threadId, botName, cwd, opening = false, footer, sponsored }: {
  threadId: string; botName: string; cwd?: string;
  /** nobody has written here and the bot is about to: it shows at work where its first message will land */
  opening?: boolean;
  /** a row of pills under the latest message (what the system still has to allow: ThreadView's `SetupPill`) */
  footer?: ReactNode;
  /** the newest reply gets a sponsored card under it (SponsoredCard.tsx) */
  sponsored?: { id: string; question: string } | null;
}) {
  useT();
  const ids = useStore((s) => s.convo[threadId]?.ids ?? EMPTY);
  const onHold = useStore((s) => !!s.threads.find((x) => x.id === threadId)?.held);
  const loaded = useStore((s) => !!s.convo[threadId]?.loaded);
  // grey bubbles only with nothing to show: what's kept (a saved copy, a chat read before) shows while the newest page
  // comes; with nothing kept they come after half a second, also while the computer is still connecting (a cloud
  // computer waking), not only once its page is asked for. A connection gone for long is said in words (ReconnectBanner)
  const waiting = useStore((s) => !!s.convo[threadId]?.loading || s.conn !== 'connected');
  const lost = useHeldFor(useStore((s) => s.conn !== 'connected'));
  const reading = useHeldFor(waiting && !loaded && !ids.length && !opening, 500) && !lost;
  // the newest page couldn't be had and nothing is kept to show: say so, with Try again
  const failed = useStore((s) => !!s.convo[threadId]?.failed) && !waiting && !loaded && !ids.length;
  const hasMore = useStore((s) => !!s.convo[threadId]?.hasMore);
  const [limit, setLimit] = useState(() => leftAt.get(threadId)?.limit ?? WINDOW);
  const [paging, setPaging] = useState(false);
  const [showJump, setShowJump] = useState(false);
  /** the replies already finished when the reader left the end: any that finish after are new to them, and the arrow counts them */
  const seen = useRef<ReadonlySet<string> | null>(null);
  if (!showJump) seen.current = null;
  else seen.current ??= finishedReplies(threadId, ids);
  // while away, how many replies have finished: a number, so the list draws again only when one finishes
  useStore((s) => (showJump ? finishedCount(s.convo[threadId]) : -1));
  const fresh = seen.current ? [...finishedReplies(threadId, ids)].filter((id) => !seen.current!.has(id)).length : 0;
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  /** stick to the end as content grows; only the reader's own gestures turn it off */
  const follow = useRef(true);
  /** the next move to the end springs (a reply's bubble landing); streaming re-sticks stay instant */
  const riseNext = useRef(false);
  const onRise = useCallback(() => { if (follow.current) riseNext.current = true; }, []);
  const programmaticUntil = useRef(0);
  const jumpTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** where a wheel/key gesture started, checked once it has had a frame or two to move */
  const gesture = useRef<{ scrollTop: number; wasFollowing: boolean; keyboard?: boolean } | null>(null);
  const gestureFrame = useRef<number | null>(null);
  /**
   * The first row drawn when older rows were asked for, and its place in the content then: once they are drawn above
   * it, the scroll moves by however far it went down. Measured in the content, not the viewport, so scrolling done
   * between asking and drawing (a page awaited) is kept, not undone.
   */
  const anchor = useRef<{ firstId: string; pos: number } | null>(null);
  const rowPos = (id: string): number | null => {
    const row = content.current?.querySelector(`[data-message-id="${CSS.escape(id)}"]`);
    return row && content.current ? row.getBoundingClientRect().top - content.current.getBoundingClientRect().top : null;
  };
  /**
   * The first reply not seen yet when this chat opened (it is marked read as it shows), or one that turns up unseen
   * while it is open behind another window: the NEW line stays above it until the chat opens again.
   */
  const unreadFrom = useStore((s) => { const u = s.unread[threadId]; return typeof u === 'string' ? u : null; });
  const [newFrom, setNewFrom] = useState(unreadFrom);
  if (unreadFrom && !newFrom) setNewFrom(unreadFrom);
  // once you write in the chat after it, what came before is read: the line goes
  const wrote = useStore((s) => {
    const c = newFrom ? s.convo[threadId] : undefined;
    return !!c && wroteSince(c.ids.map((id) => c.byId[id]!).filter(Boolean), newFrom!);
  });
  if (wrote && newFrom && !unreadFrom) setNewFrom(null);
  /** ids present when the chat first loaded (or paged in): a later one you sent from here brings the end back into view */
  const known = useRef<Set<string> | null>(null);
  if (!known.current && loaded) known.current = new Set(ids);

  const start = Math.max(0, ids.length - limit);
  // your messages the bot never read (each marked by an empty stopped reply: protocol `unreadMark`)
  const unreadSig = useStore((s) => {
    const c = s.convo[threadId];
    let sig = '';
    if (c) for (const id of c.ids) { const m = c.byId[id]; const of = m ? unreadMark(m) : undefined; if (of) sig += `${of} `; }
    return sig;
  });
  const notRead = useMemo(() => new Set(unreadSig.split(' ').filter(Boolean)), [unreadSig]);
  const deleted = useDeletedFiles((s) => s.files);
  const computer = useRemoteComputer();
  const trail = useWorkTrail();
  // the lines that don't show: a side thread's, from before they were removed, and a message whose files were all it had and are deleted
  const hiddenSig = useStore((s) => {
    const byId = s.convo[threadId]?.byId;
    return byId ? ids.slice(start).filter((id) => { const m = byId[id]; return !!m && ((m.via === 'system' && isOldThreadLine(m)) || (onHold && waitsForTurn(m)) || emptied(m, deleted, computer, trail)); }).join(' ') : '';
  });
  // a memory line an older computer still adds (memory works quietly now) never shows
  const visible = useMemo(() => {
    const byId = getState().convo[threadId]?.byId ?? {};
    const hidden = new Set(hiddenSig.split(' '));
    return ids.slice(start).filter((id) => { const m = byId[id]; return !m || (!isMemoryNotice(m) && !hidden.has(id)); });
  }, [threadId, ids, start, hiddenSig]);
  const mayHaveOlder = start > 0 || hasMore;
  // a message's time never changes, so the labels only follow the rows on screen
  const separators = useMemo(() => {
    const byId = getState().convo[threadId]?.byId ?? {};
    return conversationSeparators(visible.map((id) => byId[id] ?? { createdAt: 0 }));
  }, [threadId, visible]);
  const runs = useMemo(() => {
    const byId = getState().convo[threadId]?.byId ?? {};
    return sentRuns(visible.map((id) => byId[id]), separators);
  }, [threadId, visible, separators]);
  // only worked out when a routine's prompt is among the rows (most chats have none)
  const folding = useStore((s) => {
    const byId = s.convo[threadId]?.byId;
    return !!byId && visible.some((id) => byId[id]?.via === 'routine' && byId[id]?.role === 'user');
  });
  const foldSig = useStore((s) => (folding && s.convo[threadId] ? foldSignature(foldItems(threadId, visible, separators)) : ''));
  const items = useMemo(
    () => (foldSig ? foldItems(threadId, visible, separators) : visible.map((id, index): TranscriptItem => ({ kind: 'message', key: rowKeyOf(id), id, index }))),
    [foldSig, threadId, visible, separators],
  );

  // since when the bot has shown at work on the chat's first message; none where the person wrote first
  const openingAt = useRef<number | undefined>(undefined);
  const first = ids[0];
  if (opening && !first) openingAt.current ??= Date.now();
  else if (!first || getState().convo[threadId]?.byId[first]?.role !== 'agent') openingAt.current = undefined;
  const since = openingAt.current;
  /** the reply that has the opening's row, once it is known which ('': the person wrote before it) */
  const openingId = useRef<string | undefined>(undefined);
  const greeted = useStore((s) => !!first && s.convo[threadId]?.byId[first]?.status === 'complete');
  if (since === undefined) openingId.current = undefined;
  else if (first) openingId.current ??= !greeted ? first : ids[1] && getState().convo[threadId]?.byId[ids[1]]?.role === 'user' ? '' : ids[1];
  const alone = useHeldFor(since !== undefined && !!first && openingId.current === undefined, HELLO_ALONE_MS);
  const awaited = since !== undefined && openingId.current === undefined && !alone;

  /** where the chat's last row showed just before a message landed under it (one you sent, or a reply while the chat
   * follows the end): the chat springs up from there (the rows drawn can slide too, so the scroll alone doesn't say) */
  const riseFrom = useRef<{ id: string; top: number } | null>(null);
  const drawn = useRef(visible);
  if (drawn.current !== visible) {
    const last = drawn.current[drawn.current.length - 1];
    drawn.current = visible;
    const k = known.current;
    const byId = getState().convo[threadId]?.byId;
    if (k && last && visible.slice(-2).some((id) => !k.has(id) && !k.has(rowKeyOf(id)) && (follow.current || isLocalSend(byId?.[id])))) {
      const row = scroller.current?.querySelector(`[data-message-id="${CSS.escape(last)}"]`);
      riseFrom.current = row ? { id: last, top: row.getBoundingClientRect().top } : null;
    }
  }

  const railFrame = useRef<number | null>(null);
  /**
   * The rows springing up under a message that landed, the scroll already at the end: a `translate` alone on each row
   * that shows or comes into view as they move (the compositor runs them; moving the whole list would repaint every
   * row drawn, all of a long chat once it has been scrolled through), the rows above staying where they are.
   */
  const rise = useRef<{ anims: Animation[]; row: HTMLElement } | null>(null);
  const toBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    stopFrame(railFrame);
    programmaticUntil.current = Math.max(programmaticUntil.current, performance.now() + PROGRAMMATIC_SCROLL_MS);
    const from = el.scrollTop;
    el.scrollTop = el.scrollHeight;
    const list = content.current;
    if (!smooth) return;
    const was = riseFrom.current;
    riseFrom.current = null;
    if (!list?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // from where the rows show now, a rise still under way included, so one landing mid-rise carries on from there
    const at = rise.current ? offsetY(rise.current.row) : 0;
    rise.current?.anims.forEach((a) => a.cancel());
    rise.current = null;
    const row = was && el.querySelector(`[data-message-id="${CSS.escape(was.id)}"]`);
    const shift = Math.min(row ? was.top - row.getBoundingClientRect().top : el.scrollTop - from + at, el.clientHeight);
    if (shift <= 1) return;
    // from the end up to the first row that starts above what shows by `shift`: the gap above it never shows
    const above = el.getBoundingClientRect().top - shift;
    const moving: HTMLElement[] = [];
    for (let n = list.lastElementChild as HTMLElement | null; n; n = n.previousElementSibling as HTMLElement | null) {
      moving.push(n);
      if (n.getBoundingClientRect().top <= above) break;
    }
    const anims = moving.map((n) => n.animate([{ translate: `0 ${shift}px` }, { translate: '0 0' }], { duration: SEND_RISE_MS, easing: spring() }));
    const now = { anims, row: moving[0]! };
    rise.current = now;
    anims[0]!.onfinish = () => { if (rise.current === now) rise.current = null; };
  }, []);
  useEffect(() => () => { rise.current?.anims.forEach((a) => a.cancel()); stopFrame(railFrame); }, []);

  const hideJump = useCallback(() => {
    clearTimeout(jumpTimer.current);
    jumpTimer.current = undefined;
    setShowJump(false);
  }, []);
  const showJumpSoon = useCallback(() => {
    clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => setShowJump(true), SHOW_JUMP_DELAY_MS);
  }, []);
  useEffect(() => () => {
    clearTimeout(jumpTimer.current);
    if (gestureFrame.current !== null) cancelAnimationFrame(gestureFrame.current);
  }, []);

  const resume = useCallback((scroll: boolean) => {
    follow.current = true;
    hideJump();
    if (scroll) toBottom();
  }, [hideJump, toBottom]);

  /** A gesture takes the scroll from auto-follow (only when there is anything to scroll). */
  const detach = useCallback(() => {
    if (gestureFrame.current !== null) { cancelAnimationFrame(gestureFrame.current); gestureFrame.current = null; }
    stopFrame(railFrame);
    riseNext.current = false;
    programmaticUntil.current = 0;
    const el = scroller.current;
    if (el && el.scrollHeight > el.clientHeight + 1) follow.current = false;
  }, []);

  /** After a gesture: back at the end resumes following, anywhere else shows the arrow. */
  const release = useCallback(() => {
    gesture.current = null;
    const el = scroller.current;
    if (!el) return;
    if (nearEnd(el)) resume(false);
    else { follow.current = false; showJumpSoon(); }
  }, [resume, showJumpSoon]);

  const onScrollGesture = useCallback((upward: boolean) => {
    const el = scroller.current;
    if (!el) return;
    if (!upward && follow.current && nearEnd(el)) return;
    // a gesture that starts more than a viewport above the end is reading, so it must not snap back
    const origin = gesture.current ?? {
      scrollTop: el.scrollTop,
      wasFollowing: follow.current && nearEnd(el, el.clientHeight) && (!upward || nearEnd(el)),
    };
    detach();
    gesture.current = origin;
    // native scrolling settles a frame or two later; judge the gesture by where it went
    gestureFrame.current = requestAnimationFrame(() => {
      gestureFrame.current = requestAnimationFrame(() => {
        gestureFrame.current = null;
        gesture.current = null;
        // a nested or no-op wheel must not strand follow
        if (origin.wasFollowing && el.scrollTop >= origin.scrollTop) resume(true);
        else release();
      });
    });
  }, [detach, release, resume]);

  // keyboard scrolling inside the transcript (not while typing)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const el = scroller.current;
      const t = e.target;
      if (!el || !(t instanceof Element) || !el.contains(t) || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t.closest('input, textarea, [contenteditable]') || !SCROLL_KEYS.includes(e.key)) return;
      if (e.key === ' ' && t.closest('button, a, [role="button"]')) return;
      const upward = e.key === 'ArrowUp' || e.key === 'PageUp' || e.key === 'Home' || (e.key === ' ' && e.shiftKey);
      if (!upward) { onScrollGesture(false); return; }
      if (el.scrollTop <= 0) return;
      const origin = gesture.current?.keyboard ? gesture.current : { scrollTop: el.scrollTop, wasFollowing: follow.current && nearEnd(el, el.clientHeight), keyboard: true };
      detach();
      gesture.current = origin;
      showJumpSoon();
    };
    const onKeyUp = () => {
      const origin = gesture.current;
      if (!origin?.keyboard) return;
      // key scrolling can start after keyup; give it a moment, then recover a no-op gesture
      const deadline = performance.now() + 150;
      const check = () => {
        gestureFrame.current = null;
        const el = scroller.current;
        if (!el || gesture.current !== origin) return;
        const movedUp = el.scrollTop < origin.scrollTop - 1;
        if (!movedUp && performance.now() < deadline) { gestureFrame.current = requestAnimationFrame(check); return; }
        gesture.current = null;
        if (origin.wasFollowing && !movedUp) resume(true);
        else release();
      };
      gestureFrame.current = requestAnimationFrame(check);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onKeyUp);
    };
  }, [detach, onScrollGesture, release, resume, showJumpSoon]);

  // back on a chat that was scrolled up: the same row stands where it stood
  const drawnLimit = useRef(limit);
  drawnLimit.current = limit;
  useLayoutEffect(() => {
    const at = leftAt.get(threadId);
    const el = scroller.current;
    const row = at && el?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(at.id)}"]`);
    if (at && el && row) {
      follow.current = false;
      setShowJump(true);
      el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - at.top;
    }
    return () => {
      leftAt.delete(threadId);
      if (!el || follow.current || nearEnd(el)) return;
      const view = el.getBoundingClientRect().top;
      const first = [...el.querySelectorAll<HTMLElement>('[data-message-id]')].find((r) => r.getBoundingClientRect().bottom > view);
      if (first) leftAt.set(threadId, { id: first.dataset.messageId!, top: first.getBoundingClientRect().top - view, limit: drawnLimit.current });
    };
  }, [threadId]);

  // a saved copy on screen first: its fresh page landing keeps a reader who scrolled up where they are
  useLayoutEffect(() => { if (follow.current) toBottom(); if (loaded) markOnce('appubot:transcript-painted', true); }, [loaded, toBottom]);

  // keep the reading position when older messages are prepended; a message you send re-arms following
  useLayoutEffect(() => {
    const k = known.current;
    let sent = false;
    if (k) {
      const byId = getState().convo[threadId]?.byId;
      // (the computer's copy taking a local one's row is the same message: no second re-arm)
      if (visible.some((id) => !k.has(id) && !k.has(rowKeyOf(id)) && isLocalSend(byId?.[id]))) {
        if (gestureFrame.current !== null) { cancelAnimationFrame(gestureFrame.current); gestureFrame.current = null; }
        gesture.current = null;
        sent = true;
        resume(false);
      }
      visible.forEach((id) => k.add(id));
    }
    const el = scroller.current;
    if (el && anchor.current && anchor.current.firstId !== visible[0]) {
      const pos = rowPos(anchor.current.firstId);
      if (pos !== null) el.scrollTop += pos - anchor.current.pos;
      anchor.current = null;
    }
    // a message landing at the end: the chat springs up to it before this frame is drawn (its size may not change)
    if (riseFrom.current || sent) {
      if (follow.current) toBottom(true);
      riseFrom.current = null;
    }
  });

  /** a sponsored card is taking its room: what is being read stays where it is, the card comes in under it */
  const cardComing = useRef(false);
  const onCardRoom = useCallback(() => { cardComing.current = true; }, []);
  // growth (deltas, new rows, images) keeps the end in view while following
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const card = cardComing.current;
      cardComing.current = false;
      if (!follow.current) return;
      const at = scroller.current;
      if (card && at && !nearEnd(at)) { follow.current = false; setEdges((e) => ({ ...e, bottom: true })); return; }
      const smooth = riseNext.current;
      riseNext.current = false;
      toBottom(smooth);
    });
    ro.observe(el);
    // the viewport shrinks too, e.g. when an approval docks onto the composer
    if (scroller.current) ro.observe(scroller.current);
    return () => ro.disconnect();
  }, [toBottom]);

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    // edge fades only once there is something past that edge
    const top = el.scrollTop > 0;
    const bottom = distanceFromEnd(el) > AT_END_PX;
    setEdges((e) => (e.top === top && e.bottom === bottom ? e : { top, bottom }));
    // a detached reader who scrolls back down to the very end follows again; layout never detaches
    if (!follow.current && !gesture.current && nearEnd(el)) resume(false);
    if (el.scrollTop <= PRELOAD_PX) nearTop();
    checkNew();
  };

  /** The rail's tick: the chat glides to that message, its top a little under the view's top, and stops following. */
  const goTo = useCallback((id: string) => {
    const el = scroller.current;
    const row = content.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (!el || !row) return;
    detach();
    const from = el.scrollTop;
    const to = Math.min(el.scrollHeight - el.clientHeight, Math.max(0, row.getBoundingClientRect().top - el.getBoundingClientRect().top + from - 16));
    const start = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || Math.abs(to - from) <= 1) {
      programmaticUntil.current = start + PROGRAMMATIC_SCROLL_MS;
      el.scrollTop = to;
      release();
      return;
    }
    programmaticUntil.current = start + RAIL_GLIDE_MS + PROGRAMMATIC_SCROLL_MS;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - start) / RAIL_GLIDE_MS));
      el.scrollTop = from + (to - from) * (1 - (1 - p) ** 3);
      railFrame.current = p < 1 ? requestAnimationFrame(step) : null;
      if (p >= 1) release();
    };
    railFrame.current = requestAnimationFrame(step);
  }, [detach, release]);

  const onJump = () => {
    if (gestureFrame.current !== null) { cancelAnimationFrame(gestureFrame.current); gestureFrame.current = null; }
    gesture.current = null;
    follow.current = true;
    hideJump();
    toBottom(true);
  };

  /**
   * The computer's next older page into memory (not drawn yet), one request at a time: asked for ahead of the reader
   * (see `showEarlier`), so scrolling up rarely waits on the network. Resolves with how many messages came.
   */
  const fetching = useRef<Promise<number> | null>(null);
  const fetchOlder = useCallback((): Promise<number> => {
    if (fetching.current) return fetching.current;
    const c = getState().convo[threadId];
    const oldest = c?.byId[c.ids[0] ?? ''];
    if (!c?.hasMore || !oldest) return Promise.resolve(0);
    const run = (async () => {
      try {
        const page = await rpc('threads.history', { id: threadId, limit: PAGE, before: { id: oldest.id, createdAt: oldest.createdAt, role: oldest.role } });
        page.messages.forEach((m) => known.current?.add(m.id));
        filesDeleted(page.deletedFiles ?? []);
        // older than every row drawn: they wait to be drawn (anchored, by `showEarlier`). A window with room to spare
        // (a short chat, the last growth) would take them at once, above the reader and unanchored: it shrinks to
        // what is drawn first, in the same render
        const drawn = getState().convo[threadId]?.ids.length ?? 0;
        setLimit((l) => Math.min(l, drawn));
        mergeConversation(threadId, page.messages, { hasMore: page.hasMore });
        return page.messages.length;
      } catch (e) {
        // the connection dropping isn't worth a toast: scrolling up again once it's back asks again
        if (!connectionDropped(e)) pushToast({ title: t('chat.transcript.loadFailed'), body: e instanceof Error ? e.message : undefined, level: 'error' });
        return 0;
      } finally {
        fetching.current = null;
      }
    })();
    fetching.current = run;
    return run;
  }, [threadId]);

  /** a growth of the window asked for and not drawn yet (scroll events come faster than renders) */
  const growing = useRef(false);
  const limitRef = useRef(limit);
  limitRef.current = limit;
  /** the first row drawn, as of now: from the store, which may be ahead of the last render (a page just merged) */
  const startNow = () => Math.max(0, (getState().convo[threadId]?.ids.length ?? 0) - limitRef.current);
  /**
   * Older rows: first those loaded but not drawn yet, then the computer's next page (waited for only when nothing
   * loaded is left: the spinner); what you read stays put. Each growth also asks for the page after the rows still
   * undrawn, so it is in memory before the reader gets there.
   */
  const showEarlier = useCallback(async () => {
    const el = scroller.current;
    if (!el || growing.current) return;
    growing.current = true;
    try {
      const waited = startNow() <= 0;
      if (waited) {
        setPaging(true);
        const n = await fetchOlder();
        if (!n || !scroller.current) { setPaging(false); growing.current = false; return; }
      }
      const from = startNow();
      const first = getState().convo[threadId]?.ids[from];
      const pos = first ? rowPos(first) : null;
      anchor.current = first && pos !== null ? { firstId: first, pos } : null;
      // the spinner goes in the same render as the rows it waited for, so nothing shifts twice
      setLimit((l) => l + GROW);
      if (waited) setPaging(false);
      if (from - GROW < PAGE) void fetchOlder();
      // (drawn, it is cleared at once below; this only stops a growth that drew nothing from blocking the next)
      setTimeout(() => { growing.current = false; }, 500);
    } catch {
      growing.current = false;
    }
  }, [threadId, fetchOlder]);

  /** Near the top with older rows to come: bring them in (from scrolling, the observer, and after each growth). */
  const nearTop = useCallback(() => {
    const el = scroller.current;
    if (!el || growing.current || !getState().convo[threadId]?.loaded) return;
    if (el.scrollTop > PRELOAD_PX) return;
    if (startNow() <= 0 && !getState().convo[threadId]?.hasMore) return;
    void showEarlier();
  }, [threadId, showEarlier]);

  // scrolling near the top (or a short history that doesn't fill the view) brings in older messages
  const top = useRef<HTMLDivElement>(null);
  const [topInView, setTopInView] = useState(false);
  useEffect(() => {
    const el = top.current;
    const root = scroller.current;
    if (!el || !root) return;
    const io = new IntersectionObserver(([e]) => setTopInView(!!e?.isIntersecting), { root, rootMargin: `${PRELOAD_PX}px 0px 0px 0px` });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // ⌘F (ThreadSearch): every loaded message is drawn so it can be found, and jumping to a match stops following the end
  useEffect(() => {
    const onFind = (e: Event) => {
      const d = (e as CustomEvent<FindRequest>).detail;
      if (d.threadId !== threadId) return;
      if (d.all) setLimit((l) => Math.max(l, getState().convo[threadId]?.ids.length ?? l));
      if (d.detach) detach();
      const told = d.older;
      if (told) {
        void fetchOlder().then((n) => {
          setLimit((l) => Math.max(l, getState().convo[threadId]?.ids.length ?? l));
          told(n);
        });
      }
    };
    window.addEventListener(FIND_EVENT, onFind);
    return () => window.removeEventListener(FIND_EVENT, onFind);
  }, [threadId, detach, fetchOlder]);

  // a search result: every row from it down is drawn, then it is scrolled to the middle and lit for a moment
  const jumpTo = useRef<string | null>(null);
  const [jumpAsked, setJumpAsked] = useState(0);
  useEffect(() => {
    const onJump = (e: Event) => {
      const d = (e as CustomEvent<JumpRequest>).detail;
      if (d.threadId !== threadId) return;
      const all = getState().convo[threadId]?.ids ?? EMPTY;
      const at = all.indexOf(d.messageId);
      if (at < 0) return;
      detach();
      jumpTo.current = d.messageId;
      setLimit((l) => Math.max(l, all.length - at + 2));
      setJumpAsked((n) => n + 1);
    };
    window.addEventListener(JUMP_EVENT, onJump);
    return () => window.removeEventListener(JUMP_EVENT, onJump);
  }, [threadId, detach]);
  useEffect(() => {
    const id = jumpTo.current;
    if (!id) return;
    const row = content.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (!row) return;
    jumpTo.current = null;
    follow.current = false;
    row.scrollIntoView({ block: 'center' });
  }, [jumpAsked, items]);

  // unread replies above the view (the chat opened at its end, or you scrolled down past them): a pill at the top
  // says how many; it takes you to the first, or marks them read. Gone for good once the first has been in view.
  const newCount = useStore((s) => {
    const c = newFrom ? s.convo[threadId] : undefined;
    return c ? repliesFrom(c.ids.map((id) => c.byId[id]), newFrom!) : 0;
  });
  const [newAbove, setNewAbove] = useState(false);
  const newSeen = useRef<string | null>(null);
  const checkNew = () => {
    const el = scroller.current;
    if (!newFrom || !el || !loaded || newSeen.current === newFrom) { setNewAbove(false); return; }
    const row = content.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(newFrom)}"]`);
    const place = unreadPlace(row ? row.getBoundingClientRect() : null, el.getBoundingClientRect());
    // (seen only where the chat has settled: at its end, or wherever you scrolled it; not on the way there as it opens)
    if (place === 'seen' && (!follow.current || nearEnd(el))) newSeen.current = newFrom;
    setNewAbove(place === 'above');
  };
  useLayoutEffect(checkNew);
  const showNew = () => {
    const id = newFrom;
    if (!id) return;
    newSeen.current = id;
    setNewAbove(false);
    const row = content.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
    if (row) { goTo(id); return; }
    const all = getState().convo[threadId]?.ids ?? EMPTY;
    const at = all.indexOf(id);
    if (at < 0) return;
    detach();
    jumpTo.current = id;
    setLimit((l) => Math.max(l, all.length - at + 2));
    setJumpAsked((n) => n + 1);
  };
  const readNew = () => {
    if (newFrom) newSeen.current = newFrom;
    setNewAbove(false);
    setNewFrom(null);
    ui.markRead(threadId);
  };

  // a growth has been drawn (and anchored): the next one may go; still near the top (a short history, a reader
  // waiting there), it follows at once. The observer's word only counts with the position checked (`nearTop`): it
  // reports a frame late, and as an edge only, so the scroll handler checks too.
  useLayoutEffect(() => { growing.current = false; }, [limit]);
  useEffect(() => {
    if (topInView && loaded && mayHaveOlder && !paging) nearTop();
  }, [topInView, loaded, mayHaveOlder, paging, limit, nearTop]);

  // the edge fades: over the chat's own flat colour they are two gradients laid on top (cheap); only a wallpaper behind
  // the rows (the Messages theme's, or Settings › Appearance › Chat background) masks the scroller itself, which made
  // every scroll frame composite a masked layer (~15% more main-thread time scrolling a long chat: bench/scroll.mjs)
  const messagesTheme = useMessagesTheme();
  const behind = useChatBackgroundOn();
  const wallpaper = messagesTheme || behind;
  const mask = wallpaper ? `linear-gradient(to bottom, ${edges.top ? 'transparent var(--chat-fade-from, 0px), black var(--chat-fade-to, 10px)' : 'black 0'}, ${edges.bottom ? 'black calc(100% - 18px), transparent 100%' : 'black 100%'})` : undefined;
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        data-transcript={threadId}
        onScroll={onScroll}
        onWheel={(e) => { if (!e.ctrlKey && e.deltaY !== 0) onScrollGesture(e.deltaY < 0); }}
        onPointerDown={detach}
        onPointerUp={release}
        onPointerCancel={release}
        onTouchStart={detach}
        onTouchMove={detach}
        onTouchEnd={release}
        // the list: the 20px gutter and the scrollbar's own 10px track sit outside the chat's column (index.css .chat-column)
        className="h-full overflow-x-hidden overflow-y-auto px-5 [overflow-anchor:none] [scrollbar-gutter:stable]"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
      >
        {/* the list rising under a new message stays inside this, so its offset never adds to what the chat can scroll */}
        <div className="[overflow-y:clip]">
          <div ref={content} className="chat-column chat-transcript flex flex-col pt-4">
            {failed ? (
              <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center">
                <span className="text-ui text-muted">{t('app.error.loadThread')}</span>
                <Button size="sm" onClick={() => void loadConversation(threadId)}>{t('chat.failure.retry')}</Button>
              </div>
            ) : null}
            <div ref={top} aria-hidden className="h-px shrink-0" />
            {paging ? <div className="flex justify-center pb-3 text-muted"><Spinner size={14} /></div> : null}
            {(awaited ? [...items, OPENING] : items).map((item, n) => (item.kind === 'message' ? (
              <Row key={item.id === openingId.current ? OPENING_ROW : item.key} since={item === OPENING || item.id === openingId.current ? since : undefined} threadId={threadId} id={item.id} botName={botName} cwd={cwd} separator={item !== OPENING ? separators[item.index] ?? null : since && !first ? conversationSeparators([{ createdAt: since }])[0]! : null} spot={item === OPENING ? null : runs[item.index] ?? null} isNew={item.id === newFrom} notRead={notRead.has(item.id)} onRise={onRise} arriving={n >= items.length - 2 && !!known.current && !known.current.has(item.id) && !known.current.has(item.key)} />
            ) : (
              // a routine's quiet runs leave the chat (it holds bubbles only); its runs with something to say show as replies
              null
            )))}
            {/* 8px under the last bubble: a turn leaves 14px under itself (`pb-3.5`), so the row is pulled up into it */}
            {footer ? <div className="-mt-1.5 px-1">{footer}</div> : null}
            {/* last, so nothing already on screen moves when it comes */}
            {sponsored ? <SponsoredCard key={sponsored.id} id={sponsored.id} question={sponsored.question} threadId={threadId} gap={footer ? 12 : 0} onRoom={onCardRoom} /> : null}
            {/* room under the last turn: the resting gap (the list's bottom inset less the 20px the transcript
                tucks under the floating composer) */}
            <div aria-hidden className="chat-end-room h-11 shrink-0" />
          </div>
        </div>
      </div>
      {reading ? (
        <div className="absolute inset-0 overflow-hidden px-5">
          <div className="chat-column flex h-full flex-col justify-end"><ChatSkeleton /><div aria-hidden className="chat-end-room h-11 shrink-0" /></div>
        </div>
      ) : null}
      <ScrollRail threadId={threadId} scroller={scroller} onGo={goTo} />
      {newAbove && newCount ? <UnreadPill count={newCount} onShow={showNew} onRead={readNew} /> : null}
      {wallpaper ? null : (
        <>
          <div aria-hidden className={cn('chat-top-fade pointer-events-none absolute inset-x-0 top-0 h-2.5 bg-gradient-to-b from-[var(--ab-content)] to-transparent', !edges.top && 'opacity-0')} />
          <div aria-hidden className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-[18px] bg-gradient-to-t from-[var(--ab-content)] to-transparent', !edges.bottom && 'opacity-0')} />
        </>
      )}
      <JumpButton show={showJump} fresh={fresh} onJump={onJump} />
    </div>
  );
}

/** The way back to the newest message, over the composer: a quiet arrow, or a pill counting the replies that came while away. */
export function JumpButton({ show, fresh, onJump }: { show: boolean; fresh: number; onJump: () => void }) {
  useT();
  return (
    <div
      className={cn(
        // the arrow floats 8px above the composer's top edge (plus the wrapper's own 4px), centred on the
        // column (the scrollbar's 10px track sits to its right)
        'chat-jump pointer-events-none absolute inset-x-0 bottom-2 z-30 flex justify-center py-1 pe-2.5 transition-[opacity,translate] duration-[220ms] ease-out motion-reduce:transition-none',
        show ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0',
      )}
    >
      <button
        type="button"
        onClick={onJump}
        aria-label={fresh ? tn('chat.transcript.newReplies', fresh) : t('chat.transcript.scrollDown')}
        aria-hidden={!show}
        tabIndex={show ? 0 : -1}
        className={cn(
          'chat-round ab-press ab-pill squircle flex items-center justify-center rounded-control backdrop-blur-md',
          // replies came while you read further up: a pill in the accent that says how many, else the quiet arrow
          fresh
            ? 'h-8 gap-1.5 bg-accent ps-3 pe-3.5 text-ui font-medium text-on-accent shadow-[0_4px_14px_rgba(0,0,0,.18)] hover:bg-[color-mix(in_srgb,var(--ab-accent)_88%,black)]'
            // the hover tint layers over the fill instead of replacing it, so the transcript never reads through
            : 'size-8 border border-border bg-popover text-fg hover:bg-[image:linear-gradient(var(--ab-surface-2),var(--ab-surface-2))]',
          show ? 'pointer-events-auto' : 'pointer-events-none',
        )}
      >
        <Icon icon={ArrowDown} size={14} className="size-3.5" />
        {fresh ? <span className="tabular-nums">{tn('chat.transcript.newReplies', fresh)}</span> : null}
      </button>
    </div>
  );
}

/**
 * Unread replies above the view: under the header, centred on the chat's column like the arrow at the bottom.
 */
function UnreadPill({ count, onShow, onRead }: { count: number; onShow: () => void; onRead: () => void }) {
  useT();
  return (
    <div className="chat-unread pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3 pe-5.5">
      <div
        className="ab-pill squircle ab-pop pointer-events-auto flex h-8 max-w-full min-w-0 items-center rounded-control bg-accent p-0.5 text-ui text-on-accent shadow-[0_4px_14px_rgba(0,0,0,.18)]"
      >
        <button type="button" onClick={onShow} className="ab-pill squircle flex h-control-sm min-w-0 items-center gap-1.5 rounded-control ps-2.5 pe-3 font-semibold outline-none hover:bg-black/10 active:bg-black/15 focus-visible:bg-black/15">
          <Icon icon={ArrowUp} size={14} className="size-3.5 shrink-0" />
          <span className="truncate tabular-nums">{tn('chat.transcript.newReplies', count)}</span>
        </button>
        <span aria-hidden className="h-4 w-px shrink-0 bg-current opacity-30" />
        <button type="button" onClick={onRead} className="ab-pill squircle flex h-control-sm shrink-0 items-center rounded-control ps-3 pe-3 font-medium whitespace-nowrap outline-none hover:bg-black/10 active:bg-black/15 focus-visible:bg-black/15">
          {t('ctx.markRead')}
        </button>
      </div>
    </div>
  );
}
