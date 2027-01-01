/**
 * The account's cloud brain in the window: what the Mac's core follows (`brain.*`, main's `cloudBrain.ts`), kept here
 * for the cloud's chats (brainGateway.ts), its task bar, Files, the Usage page's meters and the prompts to choose a plan.
 * Everything waits on the account's switch (`CloudAccountView.brain`): while it is off nothing here asks the Mac
 * anything, and nothing shows.
 */
import { create } from 'zustand';
import type { BrainEntry, BrainNotice, BrainStatus, BrainView, MethodName, MethodParams, MethodResult } from '@appubot/protocol';
import { localGateway } from '../../lib/gateway';
import { IS_WEB } from '../../lib/platform';
import { tryingAgain } from '../../lib/said';
import { useCloud } from '../cloud/cloudAccount';

export interface BrainLive { turnId: string; text?: string; reasoning?: string }

export interface BrainStore {
  view: BrainView | null;
  /** each chat's entries heard so far (all of a chat's once it was opened: `loaded`) */
  entries: Record<string, BrainEntry[]>;
  /** chats whose entries were read from the Mac */
  loaded: Record<string, true>;
  /** what each chat's turn in progress says so far */
  live: Record<string, BrainLive>;
  /** the last notice about the account (the free week, a limit, storage) */
  notice: BrainNotice | null;
  /** bumped when the brain couldn't replay: chats read again */
  resyncs: number;
}

export const useBrain = create<BrainStore>()(() => ({ view: null, entries: {}, loaded: {}, live: {}, notice: null, resyncs: 0 }));

type BrainMethod = Extract<MethodName, `brain.${string}`>;

/** One `brain.*` call to the Mac's core. */
export function brainCall<M extends BrainMethod>(method: M, params: MethodParams<M>, timeoutMs = 30_000): Promise<MethodResult<M>> {
  tryingAgain();
  return localGateway().call(method, params, { timeoutMs });
}

/** The account's brain is on (as the Mac last read the account). */
export const brainSwitchOn = (): boolean => !IS_WEB && useCloud.getState().view?.brain === true;
/** The window shows the brain: the switch is on and the Mac follows it. */
export const brainOn = (): boolean => brainSwitchOn() && !!useBrain.getState().view?.on;
export function useBrainOn(): boolean {
  const sw = useCloud((s) => !IS_WEB && s.view?.brain === true);
  const on = useBrain((s) => !!s.view?.on);
  return sw && on;
}

/** A chat's entries, read from the Mac the first time. */
export async function loadEntries(chatId: string): Promise<BrainEntry[]> {
  if (useBrain.getState().loaded[chatId]) return useBrain.getState().entries[chatId] ?? [];
  const { entries } = await brainCall('brain.entries', { chatId });
  useBrain.setState((s) => {
    const live = s.entries[chatId] ?? [];
    const bySeq = new Map([...entries, ...live].map((e) => [e.seq, e]));
    return { entries: { ...s.entries, [chatId]: [...bySeq.values()].sort((a, b) => a.seq - b.seq) }, loaded: { ...s.loaded, [chatId]: true } };
  });
  return useBrain.getState().entries[chatId] ?? [];
}

export async function loadBrain(refresh = false): Promise<BrainView | null> {
  try {
    const view = await brainCall('brain.view', { refresh });
    useBrain.setState({ view });
    return view;
  } catch {
    return null;
  }
}

/** A free account whose week hasn't begun, as last read. */
export const weekAhead = (s: Pick<BrainStatus, 'plan' | 'caps'> | null | undefined): boolean => s?.plan === 'free' && s.caps?.cloudEndsAt === null;
/** when a free plan with no end date yet is read again: its week may have started since the last read */
export const WEEK_READS_MS = [300, 1_000, 3_000, 30_000];
const WEEK_AGAIN_MS = 300_000;
let weekReadAt = -Infinity;

/**
 * The cloud was told its person is here, which starts a free account's week: the status read before that is read again
 * until it says so, as where the person's bots are goes by it (`botsHome`). Said often, so asked once in a while.
 */
export function readWeekStart(now = Date.now()): void {
  if (IS_WEB || now - weekReadAt < WEEK_AGAIN_MS) return;
  weekReadAt = now;
  for (const ms of WEEK_READS_MS) setTimeout(() => { if (weekAhead(useBrain.getState().view?.status)) void loadBrain(true); }, ms);
}

/** Follows the Mac's `brain.*` events while the account's switch is on. Call once with the Mac's client. */
export function watchBrain(): () => void {
  if (IS_WEB) return () => undefined;
  const g = localGateway();
  const offEvents = g.onAny((event, payload) => {
    const name = event as string;
    if (!name.startsWith('brain.')) return;
    switch (name) {
      case 'brain.updated': {
        const view = payload as BrainView;
        planSeen(useBrain.getState().view?.status, view.status);
        useBrain.setState((s) => (view.on ? { view, live: dropEnded(s.live, view) } : { view, entries: {}, loaded: {}, live: {}, notice: null }));
        return;
      }
      case 'brain.entry': {
        const e = payload as BrainEntry;
        useBrain.setState((s) => {
          const list = s.entries[e.chatId];
          const live = s.live[e.chatId];
          // an answer committed: what streamed for it so far is in the entry now
          const nextLive = live && e.kind === 'assistant' && e.turnId === live.turnId ? omit(s.live, e.chatId) : s.live;
          if (list?.some((x) => x.seq === e.seq)) return { live: nextLive };
          return { entries: { ...s.entries, [e.chatId]: [...(list ?? []), e] }, live: nextLive };
        });
        return;
      }
      case 'brain.live': {
        const f = payload as { chatId: string; turnId: string; text?: string; reasoning?: string };
        useBrain.setState((s) => ({ live: { ...s.live, [f.chatId]: { turnId: f.turnId, ...(f.text !== undefined ? { text: f.text } : {}), ...(f.reasoning !== undefined ? { reasoning: f.reasoning } : {}) } } }));
        return;
      }
      case 'brain.notice': {
        const n = payload as BrainNotice;
        takeNotice(n);
        for (const fn of noticeListeners) fn(n);
        return;
      }
      case 'brain.resync':
        useBrain.setState((s) => ({ entries: {}, loaded: {}, live: {}, resyncs: s.resyncs + 1 }));
        return;
    }
  });
  // the switch seen on (a read of the account): what the Mac follows, once
  let was = false;
  const follow = (): void => {
    const on = brainSwitchOn();
    if (on && !was) void loadBrain();
    if (!on) weekReadAt = -Infinity;
    if (!on && was) useBrain.setState({ view: null, entries: {}, loaded: {}, live: {}, notice: null });
    was = on;
  };
  const offCloud = useCloud.subscribe(follow);
  follow();
  return () => { offEvents(); offCloud(); };
}

/** Keeps the last notice the chat's plan prompt reads. The credits' and the storage's have places of their own, and would end a computer's here. */
export function takeNotice(n: BrainNotice): void {
  if (n.code === 'free_ending' || n.code === 'free_ended' || (n.code === 'limit' && n.limit === 'computer')) useBrain.setState({ notice: n });
}
/** Another plan than before: what the last one stopped is over. */
export function planSeen(was: BrainStatus | null | undefined, now: BrainStatus | null | undefined): void {
  if (was?.plan && now?.plan && was.plan !== now.plan) useBrain.setState({ notice: null });
}

const noticeListeners = new Set<(n: BrainNotice) => void>();
/** Hears each notice the brain sends (the window's toasts). */
export function onBrainNotice(fn: (n: BrainNotice) => void): () => void {
  noticeListeners.add(fn);
  return () => { noticeListeners.delete(fn); };
}

function omit<T>(r: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = r;
  return rest;
}

/** a chat's streaming text goes once its turn is over */
function dropEnded(live: Record<string, BrainLive>, view: BrainView): Record<string, BrainLive> {
  let next = live;
  for (const [chatId, l] of Object.entries(live)) if (view.turns[chatId]?.turnId !== l.turnId) next = omit(next, chatId);
  return next;
}
