// How a run looks on the board, as data: the tone of a connection from the states of the two steps it joins, and
// the run's events for the screen reader's log. Pure.
import type { WorkflowRun, WorkflowStepStatus } from '@appubot/protocol';
import type { Camera } from './geometry';

/** a connection's tone: idle (a dashed line), run (into the step going, with a comet) or done (solid) */
export type EdgeTone = 'idle' | 'run' | 'done';

/**
 * The tone of the connection from step `a` to step `b`, given the states of both on the run shown. A past run on screen
 * (`past`) draws done what both steps finished in it. Otherwise a connection runs into a step that is going, once the
 * step before it is done (or straight away when no run is open, `open` false), and is done once both are.
 */
export function edgeTone(a: WorkflowStepStatus | undefined, b: WorkflowStepStatus | undefined, o: { open: boolean; past: boolean }): EdgeTone {
  if (o.past) return a === 'done' && b === 'done' ? 'done' : 'idle';
  if (b === 'running' && (a === 'done' || !o.open)) return 'run';
  return a === 'done' && b === 'done' ? 'done' : 'idle';
}

/** a live run's tone for its progress ring and status: waiting its turn, going, or waiting at a step */
export const runTone = (r: Pick<WorkflowRun, 'status'>): 'queued' | 'running' | 'waiting' | undefined =>
  (r.status === 'queued' || r.status === 'running' || r.status === 'waiting' ? r.status : undefined);

/** the step the run controls point at: where the run waits on someone, else where it failed, else what is going */
export interface RunFocus {
  /** the step's place on the run */
  index: number;
  status: 'approval' | 'failed' | 'running';
  /** how many other steps are in the same state */
  more: number;
}

/** The step a run's status shows (an approval waiting first, then a failure, then a step going), if any. */
export function runFocus(r: Pick<WorkflowRun, 'nodes' | 'stepRuns'>): RunFocus | undefined {
  const of = (i: number): RunFocus['status'] | undefined => {
    const s = r.stepRuns[i]?.status;
    if (s === 'waiting') return r.nodes[i]?.kind === 'approval' ? 'approval' : 'running';
    if (s === 'failed') return 'failed';
    return s === 'running' ? 'running' : undefined;
  };
  for (const status of ['approval', 'failed', 'running'] as const) {
    const at = r.stepRuns.flatMap((_, i) => (of(i) === status ? [i] : []));
    // a step going beats one only waiting for its next try
    const index = status === 'running' ? (at.find((i) => r.stepRuns[i]!.status === 'running') ?? at[0]) : at[0];
    if (index !== undefined) return { index, status, more: at.length - 1 };
  }
  return undefined;
}

/** a run's progress: its steps settled (done or left out) of all of them */
export function runProgress(r: Pick<WorkflowRun, 'stepRuns'>): { done: number; total: number } {
  return { done: r.stepRuns.filter((s) => s.status === 'done' || s.status === 'skipped').length, total: r.stepRuns.length };
}

/** the camera with `box` in the middle of a `view`, at least `min` zoom */
export function cameraOn(box: { x: number; y: number; w: number; h: number }, view: { w: number; h: number }, zoom: number, min = 0.75): Camera {
  const z = Math.max(zoom, min);
  return { zoom: z, x: view.w / 2 - (box.x + box.w / 2) * z, y: view.h / 2 - (box.y + box.h / 2) * z };
}

/** one thing that happened on a run: it started or ended, or one of its steps moved */
export type RunEvent =
  | { kind: 'run'; number: number; status: WorkflowRun['status'] }
  | { kind: 'step'; number: number; index: number; status: 'running' | 'waiting' | 'done' | 'failed' | 'stopped' };

const STEP_SAID = new Set(['running', 'waiting', 'done', 'failed', 'stopped']);

/**
 * What changed from `prev` to `next` (the same run a moment apart; `prev` absent: it's new), in order: the steps
 * that moved, then the run's own state when it changed. Dry runs say nothing.
 */
export function runEvents(prev: WorkflowRun | undefined, next: WorkflowRun): RunEvent[] {
  if (next.dryRun) return [];
  const out: RunEvent[] = [];
  next.stepRuns.forEach((s, index) => {
    if (s.reused || !STEP_SAID.has(s.status) || prev?.stepRuns[index]?.status === s.status) return;
    out.push({ kind: 'step', number: next.number, index, status: s.status as Extract<RunEvent, { kind: 'step' }>['status'] });
  });
  if (prev?.status !== next.status) out.push({ kind: 'run', number: next.number, status: next.status });
  return out;
}
