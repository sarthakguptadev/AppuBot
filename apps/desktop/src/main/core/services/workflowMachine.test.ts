import { describe, expect, it } from 'vitest';
import { IllegalWorkflowMove, canMoveRun, canMoveStep, nextRunStatus, nextStepStatus } from './workflowMachine';

describe('workflow moves', () => {
  it('takes a run from its turn to its end, and back for a retry', () => {
    expect(nextRunStatus('queued', 'start')).toBe('running');
    expect(nextRunStatus('running', 'wait')).toBe('waiting');
    expect(nextRunStatus('waiting', 'resume')).toBe('running');
    expect(nextRunStatus('running', 'done')).toBe('done');
    expect(nextRunStatus('waiting', 'decline')).toBe('declined');
    for (const s of ['failed', 'stopped', 'declined'] as const) expect(nextRunStatus(s, 'retry')).toBe('queued');
  });

  it('never ends a run twice or retries one that is done', () => {
    expect(() => nextRunStatus('done', 'fail')).toThrow(IllegalWorkflowMove);
    expect(canMoveRun('done', 'retry')).toBe(false);
    expect(canMoveRun('queued', 'done')).toBe(false);
    expect(canMoveRun('running', 'decline')).toBe(false);
  });

  it('moves a step through its tries', () => {
    expect(nextStepStatus('pending', 'start')).toBe('running');
    expect(nextStepStatus('running', 'wait')).toBe('waiting');
    expect(nextStepStatus('waiting', 'resume')).toBe('running');
    expect(nextStepStatus('running', 'fail')).toBe('failed');
    expect(nextStepStatus('failed', 'retry')).toBe('pending');
    expect(nextStepStatus('pending', 'skip')).toBe('skipped');
    expect(canMoveStep('done', 'start')).toBe(false);
    expect(canMoveStep('pending', 'done')).toBe(false);
  });
});
