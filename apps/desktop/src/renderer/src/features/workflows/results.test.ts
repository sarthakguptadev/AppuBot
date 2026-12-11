/** A step's results across runs: which tries count, in what order, the one being made, and when the strip shows. */
import { describe, expect, it } from 'vitest';
import type { WorkflowRun } from '@appubot/protocol';
import { makingOf, resultsOf, showsStrip } from './ResultStrip';

const node = { id: 'n_a', kind: 'agent', x: 0, y: 0 };
const run = (id: string, number: number, status: string, step: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id, number, status, workflowId: 'wfl', trigger: 'manual', dryRun: false, name: 'W', createdAt: number * 100, edges: [],
  nodes: [node], stepRuns: [{ stepId: 'n_a', attempts: [], ...step }], ...extra,
}) as unknown as WorkflowRun;

describe('resultsOf', () => {
  it('lists finished tries oldest first, naming a run of one step without a number', () => {
    const runs = [
      run('r3', 3, 'done', { status: 'done', endedAt: 900 }, { from: { nodeId: 'n_a', only: true } }),
      run('r2', 2, 'failed', { status: 'failed', endedAt: 500 }),
      run('r1', 1, 'done', { status: 'done', endedAt: 200 }),
    ];
    expect(resultsOf(runs, 'n_a')).toEqual([
      { runId: 'r1', run: 1, at: 200, failed: false },
      { runId: 'r2', run: 2, at: 500, failed: true },
      { runId: 'r3', at: 900, failed: false },
    ]);
  });

  it('leaves out skipped, stopped and reused tries and steps a run lacks', () => {
    const runs = [
      run('r4', 4, 'done', { status: 'done', endedAt: 900, reused: true }),
      run('r3', 3, 'stopped', { status: 'stopped' }),
      run('r2', 2, 'done', { status: 'skipped' }),
    ];
    expect(resultsOf(runs, 'n_a')).toEqual([]);
    expect(resultsOf(runs, 'n_other')).toEqual([]);
  });
});

describe('makingOf', () => {
  it('is the try a run going now is on', () => {
    expect(makingOf(run('r5', 5, 'running', { status: 'running', startedAt: 700 }), 'n_a')).toEqual({ runId: 'r5', at: 700 });
    expect(makingOf(run('r5', 5, 'running', { status: 'pending' }), 'n_a')).toBeUndefined();
    expect(makingOf(run('r5', 5, 'done', { status: 'done' }), 'n_a')).toBeUndefined();
    expect(makingOf(undefined, 'n_a')).toBeUndefined();
  });
});

describe('showsStrip', () => {
  it('shows with more than one result, counting one being made, and never on an approval', () => {
    expect(showsStrip('agent', 1, false)).toBe(false);
    expect(showsStrip('agent', 1, true)).toBe(true);
    expect(showsStrip('prompt', 2, false)).toBe(true);
    expect(showsStrip('approval', 5, false)).toBe(false);
  });
});

describe('step settings of a result', () => {
  const agent = (o: Record<string, unknown>) => ({ id: 'n_a', kind: 'agent', x: 0, y: 0, botId: 'bot_1', task: 'Sum up', retries: 0, onFail: 'stop', ...o }) as never;
  it('is a patch back to the settings the run had, or none when they are in use', async () => {
    const { settingsOf } = await import('./StepSettings');
    expect(settingsOf(agent({}), agent({}))).toBeUndefined();
    expect(settingsOf(agent({ task: 'Sum up my inbox', retries: 2 }), agent({}))).toEqual({ botId: 'bot_1', task: 'Sum up my inbox', retries: 2, timeoutMin: undefined, onFail: 'stop' });
  });
  it('reads the step as the run had it and what came into it', async () => {
    const { resultSource } = await import('./StepSettings');
    const r = {
      id: 'r1', nodes: [{ id: 'n_p', kind: 'prompt', x: 0, y: 0, text: 'news' }, agent({})], edges: [{ id: 'e1', from: 'n_p', to: 'n_a' }],
      stepRuns: [{ stepId: 'n_p', status: 'done', attempts: [], output: 'Today’s news' }, { stepId: 'n_a', status: 'done', attempts: [], sent: 'Sum up: Today’s news', output: 'Done' }],
    } as unknown as WorkflowRun;
    const src = resultSource(r, 'n_a')!;
    expect(src.step.sent).toBe('Sum up: Today’s news');
    expect(src.inputs.map((x) => [x.id, x.text])).toEqual([['n_p', 'Today’s news']]);
    expect(resultSource(r, 'n_gone')).toBeUndefined();
  });
});

describe('the strip on screen', () => {
  it('is as tall as the toolbar and grows with its results up to seven', async () => {
    const { STRIP_H, stripWidth } = await import('./ResultStrip');
    expect(STRIP_H).toBe(40);
    expect(stripWidth(3)).toBeLessThan(stripWidth(4));
    expect(stripWidth(7)).toBe(stripWidth(30));
  });
});
