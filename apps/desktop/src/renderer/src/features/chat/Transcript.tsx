// The chat column: one thread of a bot, its whole history in order. It
// follows the end while new content streams in until you scroll away yourself (only wheel, touch, drag and keys
// detach it; growing content never does), offers a round "scroll to bottom" arrow while detached, renders the newest
// messages and pages older ones in as you scroll up without moving what you are reading. Separators mark
// where a sitting resumes (the first message, a new day, a gap of 4 hours); times also live in each message's footer.
// A routine's prompt is one line, and its runs with nothing to say fold into one (chat-core `foldRoutineRuns`).
// Adapted from Synara (MIT; see THIRD_PARTY_NOTICES.md).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { unreadMark, type Message } from '@appubot/protocol';
import { conversationSeparators, foldRoutineRuns, hiddenThreadLine, isMemoryNotice, wroteSince, routineOf, waitingSends, type TranscriptItem } from '@appubot/chat-core';
import { ArrowDown, ArrowUp } from '../../components/ui/icons';
import { Button, Icon, Spinner, StatusOrb, cn } from '../../components/ui';
import { rpc } from '../../lib/gateway';
import { connectionDropped, loadConversation } from '../../lib/actions';
import { getState, mergeConversation, pushToast, rowKeyOf, ui, useStore } from '../../lib/store';
import { markOnce } from '../../lib/perfMarks';
import { useChatBackgroundOn, useMessagesTheme } from '../../lib/appearance';
import { AgentTurn } from './AgentTurn';
import { UserMessage } from './UserMessage';
import { RoutineFoldLine, RoutinePromptLine } from './RoutineLines';
import type { BubbleSpot } from './Bubble';
import { sentRuns } from './sentRuns';
import { ScrollRail } from './ScrollRail';
import { clearOfToasts, repliesFrom, unreadPlace } from './unreadAbove';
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

/** A message you just sent from this Mac: the scroll glides to it. */
const isLocalSend = (m: Message | undefined) => m?.role === 'user' && m.via === 'desktop';

/** Where the conversation resumes: a quiet centred date and time, words alone (the hairlines either side went on 2026-11-17). */
export function Separator({ label }: { label: string }) {
  return (
    <div role="separator" aria-label={label} className="chat-separator mt-4 mb-3 flex items-center justify-center px-1 first:mt-0">
      <span className="shrink-0 text-[13px] leading-4 text-muted tabular-nums dark:text-[#a8a8a8]">{label}</span>
    </div>
  );
}

/**
 * Where the replies you haven't seen begin: a hairline across the column with NEW in the accent (the bot's colour),
 * centred. It stays while the chat is open and is gone the next time it opens (lib/store.ts `unread`). As it comes, the
 * word settles in and its hairlines draw outward from it (index.css `chat-new-*`).
 */
export function NewDivider() {
  useT();
  return (
    <div role="separator" aria-label={t('chat.transcript.new')} className="chat-new mt-3 mb-3 flex items-center gap-3 px-1">
      <span aria-hidden className="chat-new-line h-px flex-1 bg-accent/45" />
      <span className="chat-new-word shrink-0 text-[11px] leading-4 font-semibold tracking-[.08em] text-accent-strong uppercase">{t('chat.transcript.new')}</span>
      <span aria-hidden className="chat-new-line h-px flex-1 bg-accent/45" />
    </div>
  );
}

const Row = memo(function Row({ threadId, id, botName, cwd, separator, spot = null, isNew = false, arriving = false, notRead = false }: {
  threadId: string; id: string; botName: string; cwd?: string; separator: string | null;
  /** a message of yours the bot never read (a Stop dropped it, or it was taken back) */
  notRead?: boolean;
  /** a message of yours: where it sits in a run of them (the run's bubbles sit 2px apart) */
  spot?: BubbleSpot | null;
  /** the first reply you hadn't seen when the chat opened: the NEW line goes above it */
  isNew?: boolean;
  /** a message that turned up while the chat is open (not one it opened with or paged in): it eases in (index.css) */
  arriving?: boolean;
}) {
  const msg = useStore((s) => s.convo[threadId]?.byId[id]);
  const [enter] = useState(arriving);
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
        {msg.role === 'agent' ? <AgentTurn msg={msg} botName={botName} cwd={cwd} />
          : msg.via === 'routine' ? <RoutinePromptLine msg={msg} botName={botName} /> : <UserMessage msg={msg} botName={botName} waiting={waiting} notRead={notRead} spot={spot ?? undefined} />}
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
/** the glide to a message you just sent; the message itself is there at once */
export const SEND_GLIDE_MS = 160;
/** the glide to a message picked on the scroll rail */
export const RAIL_GLIDE_MS = 320;

const stopFrame = (frame: { current: number | null }) => { if (frame.current !== null) { cancelAnimationFrame(frame.current); frame.current = null; } };
const distanceFromEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;
const nearEnd = (el: HTMLElement, px = AT_END_PX) => distanceFromEnd(el) <= px;
const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];

export function Transcript({ threadId, botName, cwd, footer }: {
  threadId: string; botName: string; cwd?: string;
  /** a row of pills under the latest message (what the system still has to allow: ThreadView's `SetupPill`) */
  footer?: ReactNode;
}) {
  useT();
  const ids = useStore((s) => s.convo[threadId]?.ids ?? EMPTY);
  const loaded = useStore((s) => !!s.convo[threadId]?.loaded);
  // a spinner only with nothing to show: what's kept (a saved copy, a chat read before) shows while the newest page
  // comes; with nothing kept it spins from the moment the chat opens, also while the computer is still connecting (a
  // cloud computer waking), not only once its page is asked for
  const waiting = useStore((s) => !!s.convo[threadId]?.loading || s.conn !== 'connected');
  const loading = waiting && !loaded && !ids.length;
  // the newest page couldn't be had and nothing is kept to show: say so, with Try again
  const failed = useStore((s) => !!s.convo[threadId]?.failed) && !waiting && !loaded && !ids.length;
  const hasMore = useStore((s) => !!s.convo[threadId]?.hasMore);
  const [limit, setLimit] = useState(WINDOW);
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
  /** the first scroll after you send glides; streaming re-sticks stay instant */
  const glideNext = useRef(false);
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
  // the thread lines that don't show: a side thread's report, and a Started line once its threads are all done
  const hiddenSig = useStore((s) => {
    const byId = s.convo[threadId]?.byId;
    return byId ? ids.slice(start).filter((id) => byId[id]?.via === 'system' && hiddenThreadLine(byId[id]!, s.threads)).join(' ') : '';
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

  const glideFrame = useRef<number | null>(null);
  const railFrame = useRef<number | null>(null);
  const toBottom = useCallback((smooth = false) => {
    const el = scroller.current;
    if (!el) return;
    const now = performance.now();
    // a glide under way keeps going to the end as it moves (rows still landing under the sent message)
    stopFrame(railFrame);
    if (glideFrame.current !== null && !smooth) { programmaticUntil.current = Math.max(programmaticUntil.current, now + PROGRAMMATIC_SCROLL_MS); return; }
    if (glideFrame.current !== null) cancelAnimationFrame(glideFrame.current);
    glideFrame.current = null;
    const from = el.scrollTop;
    if (!smooth || matchMedia('(prefers-reduced-motion: reduce)').matches || el.scrollHeight - el.clientHeight - from <= 1) {
      programmaticUntil.current = now + PROGRAMMATIC_SCROLL_MS;
      el.scrollTop = el.scrollHeight;
      return;
    }
    programmaticUntil.current = now + SEND_GLIDE_MS + PROGRAMMATIC_SCROLL_MS;
    const step = (t: number) => {
      const p = Math.min(1, Math.max(0, (t - now) / SEND_GLIDE_MS));
      el.scrollTop = from + (el.scrollHeight - el.clientHeight - from) * (1 - (1 - p) ** 3);
      glideFrame.current = p < 1 ? requestAnimationFrame(step) : null;
    };
    glideFrame.current = requestAnimationFrame(step);
  }, []);
  useEffect(() => () => { if (glideFrame.current !== null) cancelAnimationFrame(glideFrame.current); stopFrame(railFrame); }, []);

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
    glideNext.current = false;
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

  // a saved copy on screen first: its fresh page landing keeps a reader who scrolled up where they are
  useLayoutEffect(() => { if (follow.current) toBottom(); if (loaded) markOnce('appubot:transcript-painted', true); }, [loaded, toBottom]);

  // keep the reading position when older messages are prepended; a message you send re-arms following
  useLayoutEffect(() => {
    const k = known.current;
    if (k) {
      const byId = getState().convo[threadId]?.byId;
      // (the computer's copy taking a local one's row is the same message: no second re-arm)
      if (visible.some((id) => !k.has(id) && !k.has(rowKeyOf(id)) && isLocalSend(byId?.[id]))) {
        if (gestureFrame.current !== null) { cancelAnimationFrame(gestureFrame.current); gestureFrame.current = null; }
        gesture.current = null;
        glideNext.current = true;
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
  });

  // growth (deltas, new rows, images) keeps the end in view while following
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (!follow.current) return;
      const glide = glideNext.current;
      glideNext.current = false;
      toBottom(glide);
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
  const mask = wallpaper ? `linear-gradient(to bottom, ${edges.top ? 'transparent 0, black 10px' : 'black 0'}, ${edges.bottom ? 'black calc(100% - 18px), transparent 100%' : 'black 100%'})` : undefined;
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
        <div ref={content} className="chat-column flex flex-col pt-4">
          {loading ? <div className="flex justify-center py-10"><StatusOrb loading state="working" size={24} /></div> : null}
          {failed ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-10 text-center">
              <span className="text-ui text-muted">{t('app.error.loadThread')}</span>
              <Button size="sm" onClick={() => void loadConversation(threadId)}>{t('chat.failure.retry')}</Button>
            </div>
          ) : null}
          <div ref={top} aria-hidden className="h-px shrink-0" />
          {paging ? <div className="flex justify-center pb-3 text-muted"><Spinner size={14} /></div> : null}
          {items.map((item, n) => (item.kind === 'message' ? (
            <Row key={item.key} threadId={threadId} id={item.id} botName={botName} cwd={cwd} separator={separators[item.index] ?? null} spot={runs[item.index] ?? null} isNew={item.id === newFrom} notRead={notRead.has(item.id)} arriving={n >= items.length - 2 && !!known.current && !known.current.has(item.id) && !known.current.has(item.key)} />
          ) : (
            <div key={item.key} data-message-id={item.ids[0]}>
              {separators[item.index] ? <Separator label={separators[item.index]!} /> : null}
              <RoutineFoldLine fold={item}>
                {() => item.ids.map((id) => <Row key={rowKeyOf(id)} threadId={threadId} id={id} botName={botName} cwd={cwd} separator={null} />)}
              </RoutineFoldLine>
            </div>
          )))}
          {/* 8px under the last bubble: a turn leaves 14px under itself (`pb-3.5`), so the row is pulled up into it */}
          {footer ? <div className="-mt-1.5 px-1">{footer}</div> : null}
          {/* room under the last turn: the resting gap (the list's bottom inset less the 20px the transcript
              tucks under the floating composer) */}
          <div aria-hidden className="h-11 shrink-0" />
        </div>
      </div>
      <ScrollRail threadId={threadId} scroller={scroller} onGo={goTo} />
      {newAbove && newCount ? <UnreadPill count={newCount} onShow={showNew} onRead={readNew} /> : null}
      {wallpaper ? null : (
        <>
          <div aria-hidden className={cn('pointer-events-none absolute inset-x-0 top-0 h-2.5 bg-gradient-to-b from-[var(--ab-content)] to-transparent', !edges.top && 'opacity-0')} />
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
        'pointer-events-none absolute inset-x-0 bottom-2 z-30 flex justify-center py-1 pe-2.5 transition-[opacity,translate] duration-[220ms] ease-out motion-reduce:transition-none',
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
            ? 'h-8 gap-1.5 bg-accent ps-3 pe-3.5 text-[13px] font-semibold text-on-accent shadow-[0_4px_14px_rgba(0,0,0,.18)] hover:bg-[color-mix(in_srgb,var(--ab-accent)_88%,black)]'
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
 * Unread replies above the view: under the header, centred on the chat's column like the arrow at the bottom, and
 * under the toasts when one is up where it would sit (they keep the window's top right).
 */
function UnreadPill({ count, onShow, onRead }: { count: number; onShow: () => void; onRead: () => void }) {
  useT();
  const pill = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState(0);
  useLayoutEffect(() => {
    const el = pill.current;
    if (!el) return;
    const stack = document.querySelector<HTMLElement>('[data-toast-stack]');
    const place = () => {
      // where it sits on its own: its row's top (the pill itself may be on its way down)
      const r = el.getBoundingClientRect();
      const top = el.parentElement!.getBoundingClientRect().top;
      setDrop(clearOfToasts({ left: r.left, right: r.right, top, bottom: top + r.height }, stack ? stack.getBoundingClientRect() : null));
    };
    place();
    const watch = new ResizeObserver(place);
    if (stack) watch.observe(stack);
    watch.observe(el);
    window.addEventListener('resize', place);
    return () => { watch.disconnect(); window.removeEventListener('resize', place); };
  }, []);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3 pe-5.5">
      <div
        ref={pill}
        style={drop ? { transform: `translateY(${drop}px)` } : undefined}
        className="ab-pill squircle ab-pop pointer-events-auto flex h-8 max-w-full min-w-0 items-center rounded-control bg-accent p-0.5 text-[13px] text-on-accent shadow-[0_4px_14px_rgba(0,0,0,.18)] transition-transform duration-200 ease-out motion-reduce:transition-none"
      >
        <button type="button" onClick={onShow} className="ab-pill squircle flex h-7 min-w-0 items-center gap-1.5 rounded-control ps-2.5 pe-3 font-semibold outline-none hover:bg-black/10 active:bg-black/15 focus-visible:bg-black/15">
          <Icon icon={ArrowUp} size={14} className="size-3.5 shrink-0" />
          <span className="truncate tabular-nums">{tn('chat.transcript.newReplies', count)}</span>
        </button>
        <span aria-hidden className="h-4 w-px shrink-0 bg-current opacity-30" />
        <button type="button" onClick={onRead} className="ab-pill squircle flex h-7 shrink-0 items-center rounded-control ps-3 pe-3 font-medium whitespace-nowrap outline-none hover:bg-black/10 active:bg-black/15 focus-visible:bg-black/15">
          {t('ctx.markRead')}
        </button>
      </div>
    </div>
  );
}
