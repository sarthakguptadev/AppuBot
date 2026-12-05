/**
 * Which connections see side threads (protocol `THREADS_FEATURE`, `Thread.task`). An app from before them can't tell a
 * side thread from a chat of the person's own: it would list it, and could open the bot on it. So a connection that
 * didn't name `threads` in its connect frame never gets one: not in its snapshot, its `threads.list` answers or any
 * event about one (the thread's own, its messages, its approvals and questions, its notices). A side thread's report
 * in its parent's chat still reaches it, as a plain line of that chat.
 *
 * Pure, so the gateway and the compatibility checks run the same rules.
 */
import { THREADS_FEATURE, type Snapshot, type Thread } from '@appubot/protocol';
import { isLiveTask } from '@appubot/chat-core';

/** the snapshot's chats (side threads aside): the newest by activity */
export const SNAPSHOT_CHATS = 200;
/** ended side threads a snapshot carries beside the live ones (for a connection that reads them), the newest */
export const SNAPSHOT_ENDED_SIDE = 50;

type WithTask = { id: string; task?: unknown };

/** Whether a connection named side threads among its features. */
export function readsThreads(features: readonly string[] | undefined): boolean {
  return !!features?.includes(THREADS_FEATURE);
}

const isSide = (t: { task?: unknown }): boolean => !!t.task;

/**
 * The threads a snapshot carries: the newest `SNAPSHOT_CHATS` chats, and for a connection that reads side threads
 * every live one plus the newest `SNAPSHOT_ENDED_SIDE` ended ones, so side threads never push chats out.
 */
export function snapshotThreads<T extends Pick<Thread, 'id' | 'updatedAt' | 'task'>>(all: readonly T[], features: readonly string[] | undefined): T[] {
  const newest = [...all].sort((a, b) => b.updatedAt - a.updatedAt);
  const chats = newest.filter((t) => !isSide(t)).slice(0, SNAPSHOT_CHATS);
  if (!readsThreads(features)) return chats;
  const side = newest.filter(isSide);
  const live = side.filter((t) => isLiveTask(t as { task?: { state: string } }));
  const ended = side.filter((t) => !isLiveTask(t as { task?: { state: string } })).slice(0, SNAPSHOT_ENDED_SIDE);
  return [...chats, ...live, ...ended].sort((a, b) => b.updatedAt - a.updatedAt);
}

/** A list of threads as a connection gets it: without side threads unless it reads them. */
export function gateThreads<T extends WithTask>(threads: readonly T[], features: readonly string[] | undefined): T[] {
  return readsThreads(features) ? [...threads] : threads.filter((t) => !isSide(t));
}

/**
 * A snapshot as a connection gets it: without side threads and their pending approvals unless it reads them.
 * `isSideThread` names side threads the snapshot's own list doesn't hold.
 */
export function gateSnapshot<S extends Pick<Snapshot, 'threads' | 'pendingPermissions'>>(snapshot: S, features: readonly string[] | undefined, isSideThread: (id: string) => boolean = () => false): S {
  if (readsThreads(features)) return snapshot;
  const side = new Set(snapshot.threads.filter(isSide).map((t) => t.id));
  return {
    ...snapshot,
    threads: snapshot.threads.filter((t) => !side.has(t.id)),
    pendingPermissions: snapshot.pendingPermissions.filter((p) => !side.has(p.threadId) && !isSideThread(p.threadId)),
  };
}

/**
 * An event as a connection gets it: the payload to send, or undefined when it isn't sent. Always sent to one that
 * reads side threads; to another, unless it is about one: `thread.updated` of a thread with a task, `thread.deleted`
 * of a side thread, `permission.resolved` of a side thread's approval (`isSide` answers for its id too), or anything
 * naming a side thread's `threadId` (messages, approvals, questions, notices). `isSide` answers for ids, deleted
 * side threads' included. A report's line in its parent's chat names the parent, so it is sent.
 */
export function gateEvent<P>(event: string, payload: P, features: readonly string[] | undefined, isSide: (id: string) => boolean): P | undefined {
  if (readsThreads(features) || !payload || typeof payload !== 'object') return payload;
  const p = payload as { id?: unknown; threadId?: unknown; task?: unknown };
  const side = (id: unknown): boolean => typeof id === 'string' && isSide(id);
  if (event === 'thread.updated') return p.task || side(p.id) ? undefined : payload;
  if (event === 'thread.deleted' || event === 'permission.resolved') return side(p.id) ? undefined : payload;
  return side(p.threadId) ? undefined : payload;
}
