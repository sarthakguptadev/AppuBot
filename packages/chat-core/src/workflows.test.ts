import { describe, expect, it } from 'vitest';
import type { WorkflowStep } from '@appubot/protocol';
import { badStepRefs, dryRunSteps, fillWorkflowText, previousOutput, workflowAskPrompt } from './workflows';

const now = new Date(2026, 11, 10, 9, 5).getTime();

describe('workflow text', () => {
  it('fills in the input, the step before, a step by number, the date and the time', () => {
    const c = { input: 'robots', outputs: ['one', undefined, 'three'], index: 3, now };
    expect(fillWorkflowText('{{input}} | {{ Previous }} | {{step 1}} | {{STEP 2}} | {{date}} {{time}}', c)).toBe('robots | three | one |  | 2026-12-10 09:05');
    // a step that comes later is left empty
    expect(fillWorkflowText('{{step 4}}', c)).toBe('');
    expect(previousOutput(['a', undefined, undefined], 3)).toBe('a');
  });

  it('names the steps a text can\'t use', () => {
    expect(badStepRefs('{{step 1}} {{step 3}} {{step 0}} {{step 3}}', 2)).toEqual([3, 0]);
    expect(badStepRefs('{{input}}', 0)).toEqual([]);
  });

  it('sends the step before\'s result with the prompt unless it places it', () => {
    const c = { outputs: ['Draft'], index: 1, now, workflow: 'Post', steps: 2 };
    expect(workflowAskPrompt({ prompt: 'Polish it', passPrevious: true }, c)).toBe('(Workflow "Post", step 2 of 2. Your reply is this step\'s result: the next step gets it, so reply with the result itself.)\n\nPolish it\n\nThe step before this one gave:\n\nDraft');
    expect(workflowAskPrompt({ prompt: 'Polish: {{previous}}', passPrevious: true }, c)).not.toContain('The step before');
    expect(workflowAskPrompt({ prompt: 'Fresh', passPrevious: false }, c)).not.toContain('Draft');
  });
});

describe('dry runs', () => {
  const step = (s: Partial<WorkflowStep> & Pick<WorkflowStep, 'kind'>): WorkflowStep => ({ id: `s${Math.random()}`, retries: 0, onFail: 'stop', ...s } as WorkflowStep);
  it('walks every step, with a stand-in for each reply, and stops at a step that can\'t run', () => {
    const runs = dryRunSteps([
      step({ kind: 'ask', botId: 'ada', prompt: 'Hi {{input}}', passPrevious: true }),
      step({ kind: 'notify', text: 'Got {{previous}}' }),
      step({ kind: 'ask', botId: 'gone', prompt: 'x', passPrevious: true }),
      step({ kind: 'wait', minutes: 5 }),
    ], { workflow: 'W', input: 'there', now, botName: (id) => (id === 'ada' ? 'Ada' : undefined) });
    expect(runs.map((r) => r.status)).toEqual(['done', 'done', 'failed', 'skipped']);
    expect(runs[1]!.sent).toBe('Got Ada’s reply');
    expect(runs[2]!.attempts[0]!.error).toBe('Pick a bot');
  });

  it('goes on past a failing step that carries on, and flags an empty one', () => {
    const runs = dryRunSteps([
      step({ kind: 'approval', question: '  ', onDecline: 'stop', onFail: 'continue' }),
      step({ kind: 'notify', text: '{{step 2}}' }),
    ], { workflow: 'W', now, botName: () => 'Ada' });
    expect(runs.map((r) => r.status)).toEqual(['failed', 'failed']);
    expect(runs[0]!.attempts[0]!.error).toBe('Add some text');
    expect(runs[1]!.attempts[0]!.error).toBe('Step 2 doesn’t come before this one');
  });
});
