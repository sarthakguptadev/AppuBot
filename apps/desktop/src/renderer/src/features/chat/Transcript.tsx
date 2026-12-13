// The chat column: one thread of a bot, its whole history in order. The view stays on the newest message while the
// reply streams in, until you scroll away yourself (endFollower.ts); while you're away a round arrow brings you back.
// Only the newest rows are drawn at first; older ones come in as you scroll up, without moving what you are reading.
// Separators mark where a sitting resumes (the first message, a new day, a gap of 4 hours); times also live in each
// message's footer. A routine's prompt is one line, and its runs with nothing to say fold into one (chat-core
// `foldRoutineRuns`).
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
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
import { atEnd, measure, useEndFollower } from './endFollower';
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

/** a drawn message's row in the column */
const findRow = (column: HTMLElement | null, id: string): HTMLElement | null => column?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`) ?? null;

/** Where the conversation resumes: a quiet centred date and time, words alone (the hairlines either side went on 2026-11-17). */
export function Separator({ label }: { label: string }) {
  const words = <span className="shrink-0 text-[13px] leading-4 text-muted tabular-nums dark:text-[#a8a8a8]">{label}</span>;
  return <div className="chat-separator mt-4 mb-3 flex items-center justify-center px-1 first:mt-0" role="separator" aria-label={label}>{words}</div>;
}

/**
 * Where the replies you haven't seen begin: a hairline across the column with NEW in the accent (the bot's colour),
 * centred. It stays while the chat is open and is gone the next time it opens (lib/store.ts `unread`). As it comes, the
 * word settles in and its hairlines draw outward from it (index.css `chat-new-*`).
 */
export function NewDivider() {
  useT();
  const label = t('chat.transcript.new');
  const rule = <span aria-hidden className="chat-new-line h-px flex-1 bg-accent/45" />;
  return (
    <div className="chat-new mt-3 mb-3 flex items-center gap-3 px-1" role="separator" aria-label={label}>
      {rule}
      <span className="chat-new-word shrink-0 text-[11px] leading-4 font-semibold tracking-[.08em] text-accent-strong uppercase">{label}</span>
      {rule}
    </div>
  );
}

/**
 * The room a row leaves under itself. Rows run edge to edge of the column so bubbles line up with the composer.
 * Your bubbles in a run sit 2px apart; the last of a run (or a lone one) leaves 14px, the gap a settled reply leaves
 * under itself, so the chat changes sides at one even step. A reply sets the gap under itself.
 */
function rowGap(msg: Message, spot: BubbleSpot | null): string | false {
  if (msg.role !== 'user') return false;
  return spot === 'first' || spot === 'middle' ? 'pb-0.5' : 'pb-3.5';
}

/** the ease-in a message gets when it turns up while the chat is open (index.css `chat-sent` / `chat-reply`) */
const entrance = (msg: Message) => (msg.role === 'user' ? 'chat-sent' : 'chat-reply');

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
  // the first render decides: a row that arrived keeps its entrance class, later renders never add one
  const [eases] = useState(arriving);
  // a message of yours the bot hasn't read yet because it is still on the job before it (only the chat's last few can be)
  const waiting = useStore((s) => {
    const c = s.convo[threadId];
    const tail = c?.ids.slice(-WAITING_TAIL);
    return !!c && !!tail?.includes(id) && c.byId[id]?.role === 'user' && waitingSends(tail.flatMap((x) => c.byId[x] ?? [])).includes(id);
  });
  if (!msg) return null;
  let body: ReactNode;
  if (msg.role === 'agent') body = <AgentTurn msg={msg} botName={botName} cwd={cwd} />;
  else if (msg.via === 'routine') body = <RoutinePromptLine msg={msg} botName={botName} />;
  else body = <UserMessage msg={msg} botName={botName} waiting={waiting} notRead={notRead} spot={spot ?? undefined} />;
  return (
    <>
      {separator ? <Separator label={separator} /> : null}
      {isNew ? <NewDivider /> : null}
      <div className={cn('flex flex-col', rowGap(msg, spot), eases && entrance(msg))} data-message-id={id}>{body}</div>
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
  if (list.length !== visible.length || !list.some((m) => routineOf(m))) return plainItems(visible);
  return foldRoutineRuns(list, { keyOf: rowKeyOf, separators });
}
const plainItems = (visible: readonly string[]): TranscriptItem[] => visible.map((id, index) => ({ kind: 'message', key: rowKeyOf(id), id, index }));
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

/**
 * Keeping the reader's place while older rows are drawn above: `mark` notes where a row sits in the column (not the
 * view, so scrolling done while a page is awaited is kept), and `restore` moves the scroll by however far that row
 * went down, once rows have been drawn above it.
 */
function usePlaceKeeper(column: RefObject<HTMLElement | null>) {
  const held = useRef<{ id: string; offset: number } | null>(null);
  const offsetOf = (id: string): number | null => {
    const row = findRow(column.current, id);
    return row && column.current ? row.getBoundingClientRect().top - column.current.getBoundingClientRect().top : null;
  };
  return {
    mark(id: string | undefined) {
      const offset = id ? offsetOf(id) : null;
      held.current = id && offset !== null ? { id, offset } : null;
    },
    restore(scroller: HTMLElement | null, firstDrawn: string | undefined) {
      const h = held.current;
      if (!scroller || !h || h.id === firstDrawn) return;
      const now = offsetOf(h.id);
      if (now !== null) scroller.scrollTop += now - h.offset;
      held.current = null;
    },
  };
}

/** Whether `marker` is within `margin` px above the scroller's view (or in it). */
function useNearTop(marker: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>, margin: number): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const target = marker.current;
    if (!target || !scroller.current) return;
    const watch = new IntersectionObserver((seen) => setNear(!!seen[seen.length - 1]?.isIntersecting), { root: scroller.current, rootMargin: `${margin}px 0px 0px 0px` });
    watch.observe(target);
    return () => watch.disconnect();
  }, [marker, scroller, margin]);
  return near;
}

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
  const scroller = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const { follower, arrow } = useEndFollower(scroller, column);
  /** the replies already finished when the reader left the end: any that finish after are new to them, and the arrow counts them */
  const finishedWhenLeft = useRef<ReadonlySet<string> | null>(null);
  if (!arrow) finishedWhenLeft.current = null;
  else finishedWhenLeft.current ??= finishedReplies(threadId, ids);
  // while away, how many replies have finished: a number, so the list draws again only when one finishes
  useStore((s) => (arrow ? finishedCount(s.convo[threadId]) : -1));
  const before = finishedWhenLeft.current;
  const fresh = before ? [...finishedReplies(threadId, ids)].filter((id) => !before.has(id)).length : 0;
  const [edges, setEdges] = useState({ top: false, bottom: false });
  const place = usePlaceKeeper(column);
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
    () => (foldSig ? foldItems(threadId, visible, separators) : plainItems(visible)),
    [foldSig, threadId, visible, separators],
  );

  // a saved copy on screen first: its fresh page landing keeps a reader who scrolled up where they are
  useLayoutEffect(() => {
    if (follower.following) follower.stick();
    if (loaded) markOnce('appubot:transcript-painted', true);
  }, [loaded, follower]);

  // every render: a message you sent from here that wasn't in the chat before brings the end back; rows drawn above
  // the reader keep them where they were
  useLayoutEffect(() => {
    const seen = known.current;
    if (seen) {
      const byId = getState().convo[threadId]?.byId;
      // (the computer's copy taking a local one's row is the same message: no second re-arm)
      const fromHere = visible.some((id) => !seen.has(id) && !seen.has(rowKeyOf(id)) && isLocalSend(byId?.[id]));
      if (fromHere) follower.sent();
      for (const id of visible) seen.add(id);
    }
    place.restore(scroller.current, visible[0]);
  });

  /** The rail's tick: the chat glides to that message, its top a little under the view's top, and stops following. */
  const goTo = useCallback((id: string) => {
    const row = findRow(column.current, id);
    if (row) follower.glideToRow(row);
  }, [follower]);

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
    if (growing.current || !scroller.current) return;
    growing.current = true;
    const done = () => { growing.current = false; };
    try {
      const mustWait = startNow() <= 0;
      if (mustWait) {
        setPaging(true);
        const came = await fetchOlder();
        if (!came || !scroller.current) { setPaging(false); done(); return; }
      }
      const from = startNow();
      place.mark(getState().convo[threadId]?.ids[from]);
      // the spinner goes in the same render as the rows it waited for, so nothing shifts twice
      setLimit((l) => l + GROW);
      if (mustWait) setPaging(false);
      if (from - GROW < PAGE) void fetchOlder();
      // (drawn, it is cleared at once below; this only stops a growth that drew nothing from blocking the next)
      setTimeout(done, 500);
    } catch {
      done();
    }
  }, [threadId, fetchOlder]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Near the top with older rows to come: bring them in (from scrolling, the observer, and after each growth). */
  const nearTop = useCallback(() => {
    const el = scroller.current;
    const convo = getState().convo[threadId];
    if (!el || growing.current || !convo?.loaded || el.scrollTop > PRELOAD_PX) return;
    if (startNow() > 0 || convo.hasMore) void showEarlier();
  }, [threadId, showEarlier]); // eslint-disable-line react-hooks/exhaustive-deps

  // scrolling near the top (or a short history that doesn't fill the view) brings in older messages
  const topMarker = useRef<HTMLDivElement>(null);
  const topInView = useNearTop(topMarker, scroller, PRELOAD_PX);

  // ⌘F (ThreadSearch): every loaded message is drawn so it can be found, and jumping to a match stops following the end
  useEffect(() => {
    const drawAll = () => setLimit((l) => Math.max(l, getState().convo[threadId]?.ids.length ?? l));
    const onFind = (e: Event) => {
      const ask = (e as CustomEvent<FindRequest>).detail;
      if (ask.threadId !== threadId) return;
      if (ask.all) drawAll();
      if (ask.detach) follower.letGo();
      const told = ask.older;
      if (told) void fetchOlder().then((n) => { drawAll(); told(n); });
    };
    window.addEventListener(FIND_EVENT, onFind);
    return () => window.removeEventListener(FIND_EVENT, onFind);
  }, [threadId, follower, fetchOlder]);

  // a search result (or the first unread reply, not drawn yet): every row from it down is drawn, then it is scrolled
  // to the middle of the view
  const reveal = useRef<string | null>(null);
  const [revealAsked, setRevealAsked] = useState(0);
  const askReveal = useCallback((id: string): boolean => {
    const all = getState().convo[threadId]?.ids ?? EMPTY;
    const at = all.indexOf(id);
    if (at < 0) return false;
    follower.letGo();
    reveal.current = id;
    setLimit((l) => Math.max(l, all.length - at + 2));
    setRevealAsked((n) => n + 1);
    return true;
  }, [threadId, follower]);
  useEffect(() => {
    const onJump = (e: Event) => {
      const ask = (e as CustomEvent<JumpRequest>).detail;
      if (ask.threadId === threadId) askReveal(ask.messageId);
    };
    window.addEventListener(JUMP_EVENT, onJump);
    return () => window.removeEventListener(JUMP_EVENT, onJump);
  }, [threadId, askReveal]);
  useEffect(() => {
    const id = reveal.current;
    const row = id ? findRow(column.current, id) : null;
    if (!row) return;
    reveal.current = null;
    follower.stay();
    row.scrollIntoView({ block: 'center' });
  }, [revealAsked, items, follower]);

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
    if (!el || !newFrom || !loaded || newSeen.current === newFrom) { setNewAbove(false); return; }
    const row = findRow(column.current, newFrom);
    const where = unreadPlace(row ? row.getBoundingClientRect() : null, el.getBoundingClientRect());
    // (seen only where the chat has settled: at its end, or wherever you scrolled it; not on the way there as it opens)
    if (where === 'seen' && (!follower.following || atEnd(measure(el)))) newSeen.current = newFrom;
    setNewAbove(where === 'above');
  };
  useLayoutEffect(checkNew);
  const showNew = () => {
    if (!newFrom) return;
    newSeen.current = newFrom;
    setNewAbove(false);
    if (findRow(column.current, newFrom)) goTo(newFrom);
    else askReveal(newFrom);
  };
  const readNew = () => {
    if (newFrom) newSeen.current = newFrom;
    setNewAbove(false);
    setNewFrom(null);
    ui.markRead(threadId);
  };

  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const box = measure(el);
    // edge fades only once there is something past that edge
    const next = { top: box.top > 0, bottom: !atEnd(box) };
    setEdges((cur) => (cur.top === next.top && cur.bottom === next.bottom ? cur : next));
    follower.scrolled();
    if (box.top <= PRELOAD_PX) nearTop();
    checkNew();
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
  const isArriving = (item: { id: string; key: string }, n: number) => n >= items.length - 2 && !!known.current && !known.current.has(item.id) && !known.current.has(item.key);
  const rows = items.map((item, n) => {
    if (item.kind === 'message') {
      return <Row key={item.key} threadId={threadId} id={item.id} botName={botName} cwd={cwd} separator={separators[item.index] ?? null} spot={runs[item.index] ?? null} isNew={item.id === newFrom} notRead={notRead.has(item.id)} arriving={isArriving(item, n)} />;
    }
    const label = separators[item.index];
    return (
      <div key={item.key} data-message-id={item.ids[0]}>
        {label ? <Separator label={label} /> : null}
        <RoutineFoldLine fold={item}>{() => item.ids.map((id) => <Row key={rowKeyOf(id)} threadId={threadId} id={id} botName={botName} cwd={cwd} separator={null} />)}</RoutineFoldLine>
      </div>
    );
  });
  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={scroller}
        data-transcript={threadId}
        // the gutter (px-5) and the scrollbar's stable track sit outside the chat's column (index.css .chat-column)
        className="h-full overflow-x-hidden overflow-y-auto px-5 [overflow-anchor:none] [scrollbar-gutter:stable]"
        style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
        onScroll={onScroll}
        onWheel={(e) => { if (e.deltaY && !e.ctrlKey) follower.wheel(e.deltaY < 0); }}
        onPointerDown={() => follower.letGo()}
        onTouchStart={() => follower.letGo()}
        onTouchMove={() => follower.letGo()}
        onPointerUp={() => follower.release()}
        onPointerCancel={() => follower.release()}
        onTouchEnd={() => follower.release()}
      >
        <div ref={column} className="chat-column chat-transcript flex flex-col pt-4">
          <TranscriptState loading={loading} failed={failed} threadId={threadId} />
          <div ref={topMarker} aria-hidden className="h-px shrink-0" />
          {paging ? <div className="flex justify-center pb-3 text-muted"><Spinner size={14} /></div> : null}
          {rows}
          {/* the pills sit 8px under the last bubble: the turn's own 14px (`pb-3.5`) less 6px */}
          {footer ? <div className="-mt-1.5 px-1">{footer}</div> : null}
          {/* 44px of room under the last turn, which stays clear of the composer floating over the list's foot */}
          <div aria-hidden className="h-11 shrink-0" />
        </div>
      </div>
      <ScrollRail threadId={threadId} scroller={scroller} onGo={goTo} />
      {newAbove && newCount ? <UnreadPill count={newCount} onShow={showNew} onRead={readNew} /> : null}
      {wallpaper ? null : <EdgeFades top={edges.top} bottom={edges.bottom} />}
      <JumpButton show={arrow} fresh={fresh} onJump={() => follower.backToEnd()} />
    </div>
  );
}

/** Nothing to show yet: a spinner while the newest page comes, or the failure with Try again. */
function TranscriptState({ loading, failed, threadId }: { loading: boolean; failed: boolean; threadId: string }) {
  if (loading) return <div className="flex justify-center py-10"><StatusOrb loading state="working" size={24} /></div>;
  if (!failed) return null;
  return (
    <div className="flex flex-col items-center gap-3 py-10 text-center" role="alert">
      <span className="text-ui text-muted">{t('app.error.loadThread')}</span>
      <Button size="sm" onClick={() => void loadConversation(threadId)}>{t('chat.failure.retry')}</Button>
    </div>
  );
}

/** Over the chat's flat colour: a soft fade at an edge with more past it (10px at the top, 18px at the foot). */
function EdgeFades({ top, bottom }: { top: boolean; bottom: boolean }) {
  return (
    <>
      <div aria-hidden className={cn('pointer-events-none absolute inset-x-0 top-0 h-2.5 bg-gradient-to-b from-[var(--ab-content)] to-transparent', !top && 'opacity-0')} />
      <div aria-hidden className={cn('pointer-events-none absolute inset-x-0 bottom-0 h-[18px] bg-gradient-to-t from-[var(--ab-content)] to-transparent', !bottom && 'opacity-0')} />
    </>
  );
}

/**
 * The arrow's lane: across the foot of the chat, 8px over the composer plus 4px of its own (`bottom-2` and `py-1`),
 * centred on the column with the scrollbar's 10px track kept to its right (`pe-2.5`). It drops in from 4px up.
 */
const JUMP_LANE = 'pointer-events-none absolute inset-x-0 bottom-2 z-30 flex justify-center py-1 pe-2.5 transition-[opacity,translate] duration-[220ms] ease-out motion-reduce:transition-none';
const JUMP_FACE = 'chat-round ab-press ab-pill squircle flex items-center justify-center rounded-control backdrop-blur-md';
/** replies came while you read further up: a pill in the accent that says how many */
const JUMP_COUNTING = 'h-8 gap-1.5 bg-accent ps-3 pe-3.5 text-[13px] font-semibold text-on-accent shadow-[0_4px_14px_rgba(0,0,0,.18)] hover:bg-[color-mix(in_srgb,var(--ab-accent)_88%,black)]';
/** the quiet arrow; its hover tint layers over the fill instead of replacing it, so the transcript never reads through */
const JUMP_QUIET = 'size-8 border border-border bg-popover text-fg hover:bg-[image:linear-gradient(var(--ab-surface-2),var(--ab-surface-2))]';

/** The way back to the newest message, over the composer: a quiet arrow, or a pill counting the replies that came while away. */
export function JumpButton({ show, fresh, onJump }: { show: boolean; fresh: number; onJump: () => void }) {
  useT();
  const counted = fresh ? tn('chat.transcript.newReplies', fresh) : null;
  return (
    <div className={cn(JUMP_LANE, show ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0')}>
      <button
        type="button"
        className={cn(JUMP_FACE, counted ? JUMP_COUNTING : JUMP_QUIET, show ? 'pointer-events-auto' : 'pointer-events-none')}
        aria-label={counted ?? t('chat.transcript.scrollDown')}
        aria-hidden={!show}
        tabIndex={show ? 0 : -1}
        onClick={onJump}
      >
        <Icon icon={ArrowDown} size={14} className="size-3.5" />
        {counted ? <span className="tabular-nums">{counted}</span> : null}
      </button>
    </div>
  );
}

/**
 * How far an element at the top of the chat must drop to clear the toast stack (top right of the window), kept up to
 * date as the toasts and the window change. Measured from where its row sits, since the element may be on its way down.
 */
function useToastClearance(target: RefObject<HTMLElement | null>): number {
  const [drop, setDrop] = useState(0);
  useLayoutEffect(() => {
    const el = target.current;
    if (!el) return undefined;
    const toasts = document.querySelector<HTMLElement>('[data-toast-stack]');
    const measureDrop = () => {
      const own = el.getBoundingClientRect();
      const rowTop = el.parentElement!.getBoundingClientRect().top;
      const box = { left: own.left, right: own.right, top: rowTop, bottom: rowTop + own.height };
      setDrop(clearOfToasts(box, toasts?.getBoundingClientRect() ?? null));
    };
    measureDrop();
    const sizes = new ResizeObserver(measureDrop);
    for (const watched of [toasts, el]) if (watched) sizes.observe(watched);
    window.addEventListener('resize', measureDrop);
    return () => {
      window.removeEventListener('resize', measureDrop);
      sizes.disconnect();
    };
  }, [target]);
  return drop;
}

const UNREAD_HALF = 'ab-pill squircle flex h-7 items-center rounded-control outline-none hover:bg-black/10 active:bg-black/15 focus-visible:bg-black/15';

/**
 * Unread replies above the view: under the header, centred on the chat's column like the arrow at the bottom, and
 * under the toasts when one is up where it would sit (they keep the window's top right).
 */
function UnreadPill({ count, onShow, onRead }: { count: number; onShow: () => void; onRead: () => void }) {
  useT();
  const pill = useRef<HTMLDivElement>(null);
  const drop = useToastClearance(pill);
  return (
    <div className="pointer-events-none absolute inset-x-0 top-2 z-30 flex justify-center px-3 pe-5.5">
      <div
        ref={pill}
        className="ab-pill squircle ab-pop pointer-events-auto flex h-8 max-w-full min-w-0 items-center rounded-control bg-accent p-0.5 text-[13px] text-on-accent shadow-[0_4px_14px_rgba(0,0,0,.18)] transition-transform duration-200 ease-out motion-reduce:transition-none"
        style={drop ? { transform: `translateY(${drop}px)` } : undefined}
      >
        <button type="button" className={cn(UNREAD_HALF, 'min-w-0 gap-1.5 ps-2.5 pe-3 font-semibold')} onClick={onShow}>
          <Icon icon={ArrowUp} size={14} className="size-3.5 shrink-0" />
          <span className="truncate tabular-nums">{tn('chat.transcript.newReplies', count)}</span>
        </button>
        <span aria-hidden className="h-4 w-px shrink-0 bg-current opacity-30" />
        <button type="button" className={cn(UNREAD_HALF, 'shrink-0 ps-3 pe-3 font-medium whitespace-nowrap')} onClick={onRead}>{t('ctx.markRead')}</button>
      </div>
    </div>
  );
}
