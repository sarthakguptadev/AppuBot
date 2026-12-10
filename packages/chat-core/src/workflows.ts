/**
 * Workflows (protocol `workflows.ts`): filling in a step's text from what came before, the prompt an ask step's bot
 * gets, and the dry run that walks the steps without asking anyone. One place for the computer and the apps, so a dry
 * run in the app shows the very text a real run sends.
 */
import type { WorkflowStep, WorkflowStepRun } from '@appubot/protocol';

type WorkflowAskStep = Extract<WorkflowStep, { kind: 'ask' }>;
import { t } from './i18n';

/** `{{input}}`, `{{previous}}`, `{{step 2}}`, `{{date}}`, `{{time}}`: any case, spaces inside allowed */
const PLACEHOLDER = /\{\{\s*(input|previous|date|time|step\s*(\d+))\s*\}\}/gi;
const PREVIOUS = /\{\{\s*previous\s*\}\}/i;

export interface WorkflowTextContext {
  /** what the run was started with */
  input?: string;
  /** each step's output so far, by its place in the list */
  outputs: readonly (string | undefined)[];
  /** the place of the step being filled in */
  index: number;
  now: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The output of the nearest step before `index` that gave one. */
export function previousOutput(outputs: readonly (string | undefined)[], index: number): string | undefined {
  for (let i = Math.min(index, outputs.length) - 1; i >= 0; i--) if (outputs[i] !== undefined) return outputs[i];
  return undefined;
}

/** A step's text with its placeholders filled in; a step named that hasn't run (or comes later) is left empty. */
export function fillWorkflowText(text: string, c: WorkflowTextContext): string {
  const d = new Date(c.now);
  return text.replace(PLACEHOLDER, (_m, what: string, n?: string) => {
    const key = what.toLowerCase();
    if (n !== undefined) { const i = Number(n) - 1; return i >= 0 && i < c.index ? (c.outputs[i] ?? '') : ''; }
    if (key === 'input') return c.input ?? '';
    if (key === 'previous') return previousOutput(c.outputs, c.index) ?? '';
    if (key === 'date') return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
}

/** The steps a text names that it can't use: none, or one that comes at or after `index` (1-based numbers). */
export function badStepRefs(text: string, index: number): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(PLACEHOLDER)) {
    if (m[2] === undefined) continue;
    const n = Number(m[2]);
    if ((n < 1 || n > index) && !out.includes(n)) out.push(n);
  }
  return out;
}

/**
 * What an ask step's bot is sent: a line saying where it is, the prompt filled in, and the step before's result when
 * the step passes it on and the prompt doesn't place it itself.
 */
export function workflowAskPrompt(step: Pick<WorkflowAskStep, 'prompt' | 'passPrevious'>, c: WorkflowTextContext & { workflow: string; steps: number }): string {
  const body = fillWorkflowText(step.prompt, c).trim();
  const previous = step.passPrevious && !PREVIOUS.test(step.prompt) ? previousOutput(c.outputs, c.index)?.trim() : undefined;
  return [
    `(Workflow "${c.workflow}", step ${c.index + 1} of ${c.steps}. Your reply is this step's result: the next step gets it, so reply with the result itself.)`,
    body,
    ...(previous ? [`The step before this one gave:\n\n${previous}`] : []),
  ].join('\n\n');
}

/** What a step is given, filled in: an ask step's prompt, an approval's question, a notice's text (none for a wait). */
export function workflowStepText(step: WorkflowStep, c: WorkflowTextContext & { workflow: string; steps: number }): string | undefined {
  switch (step.kind) {
    case 'ask': return workflowAskPrompt(step, c);
    case 'approval': return fillWorkflowText(step.question, c).trim();
    case 'notify': return fillWorkflowText(step.text, c).trim();
    case 'wait': return undefined;
  }
}

/** Why a step can't run as it is (one short line), or null. `botName` is undefined for a bot that is gone. */
export function workflowStepProblem(step: WorkflowStep, index: number, botName: (id: string) => string | undefined): string | null {
  const text = step.kind === 'ask' ? step.prompt : step.kind === 'approval' ? step.question : step.kind === 'notify' ? step.text : '';
  if (step.kind === 'ask' && botName(step.botId) === undefined) return t('shared.workflow.noBot');
  if (step.kind !== 'wait' && !text.trim()) return t('shared.workflow.empty');
  const bad = badStepRefs(text, index);
  if (bad.length) return t('shared.workflow.badStep', { n: bad[0]! });
  return null;
}

/**
 * A dry run: every step walked in order with nothing asked or sent. Each gets the text it would be given; an ask step
 * "answers" with a stand-in naming its bot, an approval counts as approved and a wait as over, so the text of later
 * steps shows how the run would flow. A step that can't run fails, and the run stops there unless it carries on.
 */
export function dryRunSteps(steps: readonly WorkflowStep[], o: { workflow: string; input?: string; now: number; botName: (id: string) => string | undefined }): WorkflowStepRun[] {
  const outputs: (string | undefined)[] = [];
  const runs: WorkflowStepRun[] = [];
  let stopped = false;
  steps.forEach((step, index) => {
    if (stopped) { runs.push({ stepId: step.id, status: 'skipped', attempts: [] }); return; }
    const problem = workflowStepProblem(step, index, o.botName);
    const at = { startedAt: o.now, endedAt: o.now };
    if (problem) {
      runs.push({ stepId: step.id, status: 'failed', attempts: [{ ...at, error: problem }], startedAt: o.now, endedAt: o.now });
      if (step.onFail === 'stop') stopped = true;
      return;
    }
    const sent = workflowStepText(step, { workflow: o.workflow, steps: steps.length, input: o.input, outputs, index, now: o.now });
    const output = step.kind === 'ask' ? t('shared.workflow.sample', { bot: o.botName(step.botId) ?? '' }) : undefined;
    outputs[index] = output;
    runs.push({ stepId: step.id, status: 'done', attempts: [at], ...(sent !== undefined ? { sent } : {}), ...(output !== undefined ? { output } : {}), ...(step.kind === 'approval' ? { answer: 'approved' as const } : {}), startedAt: o.now, endedAt: o.now });
  });
  return runs;
}
