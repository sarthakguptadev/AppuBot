import { describe, expect, it } from 'vitest';
import type { WorkflowRun, WorkflowStepRun } from '@appubot/protocol';
import { cameraOn, edgeTone, runEvents, runFocus, runProgress, runTone } from './runTone';

const run = (status: WorkflowRun['status'], steps: WorkflowStepRun['status'][], o: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id: 'r', workflowId: 'w', number: 3, trigger: 'manual', dryRun: false, status, name: 'W', edges: [], groups: [],
  nodes: steps.map((_, i) => ({ id: `n${i}`, kind: 'agent', x: 0, y: 0 })),
  stepRuns: steps.map((s, i) => ({ stepId: `n${i}`, status: s, attempts: [] })), createdAt: 0, ...o,
} as WorkflowRun);

describe('a connection\'s tone', () => {
  const live = { open: true, past: false };
  const ended = { open: false, past: false };
  it('is idle until the step before is done', () => {
    expect(edgeTone(undefined, undefined, ended)).toBe('idle');
    expect(edgeTone('pending', 'pending', live)).toBe('idle');
    expect(edgeTone('running', 'pending', live)).toBe('idle');
    expect(edgeTone('done', 'pending', live)).toBe('idle');
  });
  it('runs into the step going', () => {
    expect(edgeTone('done', 'running', live)).toBe('run');
    expect(edgeTone(undefined, 'running', ended)).toBe('run');
    expect(edgeTone('pending', 'running', live)).toBe('idle');
    expect(edgeTone('done', 'waiting', live)).toBe('idle');
  });
  it('is done once both steps are', () => {
    expect(edgeTone('done', 'done', live)).toBe('done');
    expect(edgeTone('done', 'failed', ended)).toBe('idle');
    expect(edgeTone('done', 'stopped', ended)).toBe('idle');
  });
  it('on a past run, is done only where both steps finished', () => {
    const past = { open: false, past: true };
    expect(edgeTone('done', 'done', past)).toBe('done');
    expect(edgeTone('done', 'running', past)).toBe('idle');
    expect(edgeTone('failed', 'skipped', past)).toBe('idle');
  });
});

describe('a run\'s tone', () => {
  it('is set only while it is live', () => {
    expect(runTone({ status: 'queued' })).toBe('queued');
    expect(runTone({ status: 'waiting' })).toBe('waiting');
    expect(runTone({ status: 'done' })).toBeUndefined();
  });
});

describe('a run\'s events', () => {
  it('says a new run and its steps that moved', () => {
    expect(runEvents(undefined, run('running', ['done', 'running', 'pending']))).toEqual([
      { kind: 'step', number: 3, index: 0, status: 'done' },
      { kind: 'step', number: 3, index: 1, status: 'running' },
      { kind: 'run', number: 3, status: 'running' },
    ]);
  });
  it('says only what changed', () => {
    const a = run('running', ['done', 'running', 'pending']);
    const b = run('failed', ['done', 'failed', 'skipped']);
    expect(runEvents(a, b)).toEqual([{ kind: 'step', number: 3, index: 1, status: 'failed' }, { kind: 'run', number: 3, status: 'failed' }]);
    expect(runEvents(b, b)).toEqual([]);
  });
  it('keeps quiet about reused results and dry runs', () => {
    const r = run('running', ['done', 'running']);
    r.stepRuns[0] = { ...r.stepRuns[0]!, reused: true };
    expect(runEvents(undefined, r).map((e) => e.kind === 'step' && e.index)).toEqual([1, false]);
    expect(runEvents(undefined, run('done', ['done'], { dryRun: true }))).toEqual([]);
  });
});

describe('the step a run points at', () => {
  it('is an approval waiting, then a failure, then a step going', () => {
    const r = run('waiting', ['done', 'running', 'waiting', 'failed']);
    r.nodes[2] = { ...r.nodes[2]!, kind: 'approval' } as never;
    expect(runFocus(r)).toEqual({ index: 2, status: 'approval', more: 0 });
    expect(runFocus(run('failed', ['done', 'failed', 'failed']))).toEqual({ index: 1, status: 'failed', more: 1 });
    expect(runFocus(run('running', ['waiting', 'running']))).toEqual({ index: 1, status: 'running', more: 1 });
    expect(runFocus(run('done', ['done', 'done']))).toBeUndefined();
  });
  it('counts settled steps for the progress ring', () => {
    expect(runProgress(run('running', ['done', 'skipped', 'running', 'pending']))).toEqual({ done: 2, total: 4 });
  });
  it('puts a step in the middle of the view, zooming in to 75% at least', () => {
    expect(cameraOn({ x: 100, y: 50, w: 200, h: 100 }, { w: 1000, h: 600 }, 0.5)).toEqual({ zoom: 0.75, x: 500 - 200 * 0.75, y: 300 - 100 * 0.75 });
    expect(cameraOn({ x: 0, y: 0, w: 100, h: 100 }, { w: 100, h: 100 }, 1.5).zoom).toBe(1.5);
  });
});
