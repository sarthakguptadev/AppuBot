/**
 * Workflows as the page reads them: the screen cache from before the board (a trigger and a list of steps) shows as
 * a board, something unreadable is left out, and an event or an answer in the old shape is read the same way.
 */
import { describe, expect, it, vi } from 'vitest';

class GatewayError extends Error { constructor(public code: string, message: string) { super(message); } }
const rpc = vi.fn();
vi.mock('../../lib/gateway', () => ({ activeComputer: () => 'mac', rpc, GatewayError }));
vi.mock('../../lib/actions', () => ({ call: vi.fn() }));

const { setState } = await import('../../lib/store');
const { WORKFLOWS_KEY, asWorkflows, keepNewestRecords, loadWorkflows, needsNewerApp, useWorkflowSupport, workflowUpdated, workflowsNow } = await import('./workflowsClient');

const oldShape = {
  id: 'wfl_old', name: 'Morning brief', enabled: true, trigger: { kind: 'schedule', cron: '30 8 * * 1-5' },
  steps: [
    { id: 'wfs_1', kind: 'ask', botId: 'bot_1', prompt: 'Sum up my inbox', passPrevious: true, retries: 0, onFail: 'stop' },
    { id: 'wfs_2', kind: 'notify', text: '{{previous}}', retries: 0, onFail: 'stop' },
  ],
  createdAt: 1, updatedAt: 2,
};
const board = { id: 'wfl_new', name: 'Board', enabled: true, nodes: [{ id: 'n1', kind: 'prompt', x: 0, y: 0, text: 'Hi' }], edges: [], createdAt: 3, updatedAt: 3 };

describe('workflows as read', () => {
  it('shows a cached workflow saved as a list as a board, and leaves out what can\'t be read', () => {
    setState({ remembered: { [WORKFLOWS_KEY]: { at: 1, value: [oldShape, { id: 'broken' }, null, board] } } } as never);
    const list = workflowsNow();
    expect(list.map((w) => w.id)).toEqual(['wfl_old', 'wfl_new']);
    const old = list[0]!;
    expect(old.nodes.map((n) => n.kind)).toEqual(['trigger', 'agent', 'output']);
    expect(old.edges).toHaveLength(2);
  });
  it('reads anything that isn\'t a list as no workflows', () => {
    expect(asWorkflows(undefined)).toEqual([]);
    expect(asWorkflows({ workflows: [] })).toEqual([]);
  });
  it('takes an update in the old shape as a board, and ignores one it can\'t read', () => {
    setState({ remembered: {} } as never);
    workflowUpdated(oldShape as never);
    workflowUpdated({ id: 'junk' } as never);
    expect(workflowsNow().map((w) => [w.id, w.nodes.length])).toEqual([['wfl_old', 3]]);
  });
});

describe('a run\'s step records', () => {
  const run = (tries: number[][]) => ({
    id: 'r', workflowId: 'w', number: 1, trigger: 'manual', dryRun: false, status: 'done', name: 'W', nodes: [], edges: [], groups: [], createdAt: 0,
    stepRuns: tries.map((at, i) => ({ stepId: `n${i}`, status: 'done', attempts: at.map((startedAt) => ({ startedAt })) })),
  }) as never;
  it('keeps the newest, each step keeping its last try', () => {
    const r = keepNewestRecords(run([[1, 5, 9], [2, 3]]), 3);
    expect(r.stepRuns.map((s) => s.attempts.map((a) => a.startedAt))).toEqual([[5, 9], [3]]);
  });
  it('leaves a run under the cap as it is', () => {
    const r = run([[1, 2]]);
    expect(keepNewestRecords(r, 5)).toBe(r);
  });
});

describe('whether the computer has workflows', () => {
  it('marks a computer that doesn\'t know the list as too old, and clears it once the list comes', async () => {
    rpc.mockRejectedValueOnce(new GatewayError('unknown_method', 'Unknown method workflows.list'));
    expect(await loadWorkflows()).toBeUndefined();
    expect(useWorkflowSupport.getState().old).toEqual(['mac']);
    rpc.mockResolvedValueOnce([board]);
    expect(asWorkflows(await loadWorkflows()).map((w) => w.id)).toEqual(['wfl_new']);
    expect(useWorkflowSupport.getState().old).toEqual([]);
  });
  it('takes any other failure as a list that couldn\'t be read, not an old computer', async () => {
    rpc.mockRejectedValueOnce(new GatewayError('internal', 'Disk full'));
    expect(await loadWorkflows()).toBeUndefined();
    expect(useWorkflowSupport.getState().old).toEqual([]);
  });
});

describe('a workflow with steps from a later version', () => {
  const later = {
    ...board, id: 'wfl_later',
    nodes: [...board.nodes, { id: 'n2', kind: 'sketch', x: 400, y: 0 }, { id: 'n3', kind: 'output', x: 800, y: 0 }],
    edges: [{ id: 'e1', from: 'n1', to: 'n2' }, { id: 'e2', from: 'n2', to: 'n3' }],
    groups: [{ id: 'g1', name: '', ids: ['n2', 'n3'] }],
  };
  it('is read with them kept as they came, marked, keeping the connections and group places they had', () => {
    const [w] = asWorkflows([later]);
    expect(w!.nodes.map((n) => [n.id, n.kind])).toEqual([['n1', 'prompt'], ['n2', 'unknown'], ['n3', 'output']]);
    expect(w!.nodes[1]).toMatchObject({ raw: { kind: 'sketch' } });
    expect(w!.edges.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(w!.groups.map((g) => g.ids)).toEqual([['n2', 'n3']]);
    expect(needsNewerApp(w!)).toBe(true);
    expect(needsNewerApp(asWorkflows([board])[0]!)).toBe(false);
  });
  it('is kept as it came, so it reads as newer again and other workflows stay as they were', () => {
    setState({ remembered: { [WORKFLOWS_KEY]: { at: 1, value: [later] } } } as never);
    workflowUpdated(board as never);
    workflowUpdated({ ...later, name: 'Renamed' } as never);
    const list = workflowsNow();
    expect(list.map((w) => w.name)).toEqual(['Renamed', 'Board']);
    expect(needsNewerApp(list[0]!)).toBe(true);
  });
});
