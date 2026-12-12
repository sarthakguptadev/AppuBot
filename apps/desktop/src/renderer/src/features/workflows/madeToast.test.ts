import { describe, expect, it } from 'vitest';
import type { Workflow, WorkflowRun } from '@appubot/protocol';
import type { AppState } from '../../lib/store';
import { ASKED_HERE_MS, MADE_FRESH_MS, askedHere, boardSpotOf, madeToTell, openWorkflow, setWorkflowOnScreen, takeStep, takeWanted, useWanted, workflowOnScreen } from './madeToast';

const NOW = 1_000_000_000;
const w = (o: Partial<Workflow> = {}) => ({ id: 'wfl_1', name: 'Digest', enabled: true, nodes: [], edges: [], groups: [], madeBy: 'b1', createdAt: NOW - 5000, updatedAt: NOW, ...o }) as Workflow;
const said = (botId: string, at: number, via = 'desktop', role = 'user') => ({
  threads: [{ id: 't1', botId }],
  convo: { t1: { ids: ['m1'], byId: { m1: { id: 'm1', role, via, createdAt: at } } } },
}) as unknown as Pick<AppState, 'threads' | 'convo'>;

describe('telling the person a bot made a workflow', () => {
  it('tells about a just-made workflow of a bot talked to here, off the Workflows page', () => {
    expect(madeToTell(w(), { ...said('b1', NOW - 60_000), mainPage: null }, NOW)).toBe(true);
  });
  it('stays quiet on the Workflows page, for one the person made, or an old one seen late', () => {
    expect(madeToTell(w(), { ...said('b1', NOW - 60_000), mainPage: 'workflows' }, NOW)).toBe(false);
    expect(madeToTell(w({ madeBy: undefined }), { ...said('b1', NOW - 60_000), mainPage: null }, NOW)).toBe(false);
    expect(madeToTell(w({ createdAt: NOW - MADE_FRESH_MS - 1 }), { ...said('b1', NOW - 60_000), mainPage: null }, NOW)).toBe(false);
  });
  it('counts only the person\'s own messages from this window, lately, to that bot', () => {
    expect(askedHere(said('b1', NOW - 60_000), 'b1', NOW)).toBe(true);
    expect(askedHere(said('b2', NOW - 60_000), 'b1', NOW)).toBe(false);
    expect(askedHere(said('b1', NOW - ASKED_HERE_MS - 1), 'b1', NOW)).toBe(false);
    expect(askedHere(said('b1', NOW - 60_000, 'mobile'), 'b1', NOW)).toBe(false);
    expect(askedHere(said('b1', NOW - 60_000, 'desktop', 'agent'), 'b1', NOW)).toBe(false);
  });
  it('has nothing to open until asked', () => {
    expect(takeWanted(() => true)).toBeNull();
  });
});

describe('a workflow\'s own thread, answered on its board', () => {
  const run = { id: 'run_1', workflowId: 'wf_1', nodes: [{ id: 'n_tr' }, { id: 'n_ask' }], stepRuns: [{ status: 'done' }, { status: 'running', threadId: 'th_step' }] } as unknown as WorkflowRun;
  const threads = [
    { id: 'th_main' },
    { id: 'th_chat', workflow: { id: 'wf_1', runId: 'chat' } },
    { id: 'th_step', workflow: { id: 'wf_1', runId: 'run_1' } },
    { id: 'th_old', workflow: { id: 'wf_1', runId: 'run_0' } },
  ];
  it('opens the chat\'s questions in the workflow\'s chat, and a step\'s on that step', () => {
    expect(boardSpotOf('th_chat', threads, {})).toEqual({ workflowId: 'wf_1', workflowStep: 'chat' });
    expect(boardSpotOf('th_step', threads, { wf_1: [run] })).toEqual({ workflowId: 'wf_1', workflowStep: 'n_ask' });
  });
  it('still opens the workflow for a run not loaded here, and leaves the bot\'s own chats alone', () => {
    expect(boardSpotOf('th_old', threads, { wf_1: [run] })).toEqual({ workflowId: 'wf_1' });
    expect(boardSpotOf('th_step', threads, {})).toEqual({ workflowId: 'wf_1' });
    expect(boardSpotOf('th_main', threads, { wf_1: [run] })).toBeUndefined();
    expect(boardSpotOf('th_gone', threads, {})).toBeUndefined();
  });
  it('hands the step to that workflow\'s board once, once it has the step', () => {
    openWorkflow('wf_1', 'n_ask');
    expect(takeWanted((id) => id === 'wf_1')).toBe('wf_1');
    expect(takeStep('wf_2', () => true)).toBeNull();
    expect(takeStep('wf_1', () => false)).toBeNull();
    expect(takeStep('wf_1', (x) => x === 'n_ask')).toBe('n_ask');
    expect(takeStep('wf_1', () => true)).toBeNull();
    openWorkflow('wf_1');
    expect(useWanted.getState().step).toBeNull();
  });
});

describe('a workflow on screen', () => {
  it('is the one open on the Workflows page, and only while that page is up', () => {
    setWorkflowOnScreen('wf_1');
    expect(workflowOnScreen({ mainPage: 'workflows' }, 'wf_1')).toBe(true);
    expect(workflowOnScreen({ mainPage: 'workflows' }, 'wf_2')).toBe(false);
    expect(workflowOnScreen({ mainPage: null }, 'wf_1')).toBe(false);
    setWorkflowOnScreen(null);
    expect(workflowOnScreen({ mainPage: 'workflows' }, 'wf_1')).toBe(false);
  });
});
