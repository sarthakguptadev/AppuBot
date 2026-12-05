/**
 * Where a side thread stands (protocol `TASK_STATES`) and what moves it on: the whole table in one place, so the core
 * never sets a state any other way. `TasksService` saves the state a move gives before it acts on it (the report into
 * its outbox, the cancel, the next start). A move the table doesn't have throws (`IllegalTaskMove`): it is logged and
 * never reaches the apps.
 */
import type { TaskState } from '@appubot/protocol';

/**
 * What happens to a side thread:
 * - `start`: it is started and runs now; `queue`: it is started and waits for a slot (the caps of its task or the
 *   computer's); `slot`: a slot freed and it runs; `busy`: the cloud computer had no agent left for it after all, so it
 *   waits again.
 * - `wait`: it waits on the person (an approval, a question) or the screen; `answered`: it goes on.
 * - `turn`: a turn ended with no report, and AppuBot sends it on.
 * - `done`, `fail`, `block`: its report (`report_to_parent`, or AppuBot's for it); `ask`: it asked the thread that
 *   started it (`ask_parent`); `unblock`: that thread answered, or the person wrote.
 * - `stop`: stopped (itself, a thread above it, the person, a cap); `reopen`: an ended one runs again.
 */
export const TASK_EVENTS = ['start', 'queue', 'slot', 'busy', 'wait', 'answered', 'turn', 'done', 'fail', 'block', 'ask', 'unblock', 'stop', 'reopen'] as const;
export type TaskEvent = (typeof TASK_EVENTS)[number];

/** the table: for each event, the state it moves each state it applies to into (`new`: a side thread being made) */
const MOVES: Record<TaskEvent, Partial<Record<TaskState | 'new', TaskState>>> = {
  start: { new: 'working' },
  queue: { new: 'queued' },
  slot: { queued: 'working' },
  busy: { working: 'queued' },
  wait: { working: 'waiting' },
  answered: { waiting: 'working' },
  turn: { working: 'working' },
  done: { working: 'done' },
  fail: { working: 'failed', queued: 'failed' },
  block: { working: 'blocked' },
  ask: { working: 'blocked' },
  unblock: { blocked: 'working' },
  stop: { queued: 'stopped', working: 'stopped', waiting: 'stopped', blocked: 'stopped' },
  reopen: { done: 'working', failed: 'working', stopped: 'working' },
};

export class IllegalTaskMove extends Error {
  constructor(public readonly from: TaskState | 'new', public readonly event: TaskEvent) {
    super(`side thread: no move from ${from} on ${event}`);
    this.name = 'IllegalTaskMove';
  }
}

/** The state `event` moves a side thread in `state` into (`new` for one being made); throws for a move the table hasn't. */
export function nextTaskState(state: TaskState | 'new', event: TaskEvent): TaskState {
  const next = MOVES[event]?.[state];
  if (!next) throw new IllegalTaskMove(state, event);
  return next;
}

/** Whether the table has that move. */
export function canMove(state: TaskState | 'new', event: TaskEvent): boolean {
  return !!MOVES[event]?.[state];
}
