import { describe, expect, it } from 'vitest';
import { openWorkflow, takeStep, takeWanted, useWanted } from './openWorkflow';

describe('a workflow to open', () => {
  it('has nothing to open until asked', () => {
    expect(takeWanted(() => true)).toBeNull();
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
