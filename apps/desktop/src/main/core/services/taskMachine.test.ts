/** The side-thread state table: every state against every event, the moves it has and the ones it refuses. */
import { describe, expect, it } from 'vitest';
import { TASK_STATES, type TaskState } from '@appubot/protocol';
import { IllegalTaskMove, TASK_EVENTS, canMove, nextTaskState, type TaskEvent } from './taskMachine';

/** the plan's table, written out again by hand */
const EXPECTED: Record<string, TaskState> = {
  'new start': 'working',
  'new queue': 'queued',
  'queued slot': 'working',
  'working busy': 'queued',
  'working wait': 'waiting',
  'waiting answered': 'working',
  'working turn': 'working',
  'working done': 'done',
  'working fail': 'failed',
  'queued fail': 'failed',
  'working block': 'blocked',
  'working ask': 'blocked',
  'blocked unblock': 'working',
  'queued stop': 'stopped',
  'working stop': 'stopped',
  'waiting stop': 'stopped',
  'blocked stop': 'stopped',
  'done reopen': 'working',
  'failed reopen': 'working',
  'stopped reopen': 'working',
};

describe('the side-thread state table', () => {
  const states: (TaskState | 'new')[] = ['new', ...TASK_STATES];
  for (const s of states) {
    for (const e of TASK_EVENTS) {
      const want = EXPECTED[`${s} ${e}`];
      it(want ? `${s} --${e}--> ${want}` : `refuses ${e} from ${s}`, () => {
        if (want) {
          expect(nextTaskState(s, e)).toBe(want);
          expect(canMove(s, e)).toBe(true);
        } else {
          expect(() => nextTaskState(s, e)).toThrow(IllegalTaskMove);
          expect(canMove(s, e)).toBe(false);
        }
      });
    }
  }

  it('has no move the plan lacks', () => {
    let moves = 0;
    for (const s of states) for (const e of TASK_EVENTS) if (canMove(s, e as TaskEvent)) moves++;
    expect(moves).toBe(Object.keys(EXPECTED).length);
  });

  it('never leaves an ended thread except by reopening it', () => {
    for (const s of ['done', 'failed', 'stopped'] as const) {
      for (const e of TASK_EVENTS) if (e !== 'reopen') expect(canMove(s, e)).toBe(false);
    }
  });
});
