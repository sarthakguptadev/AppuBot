/**
 * A bot's workflow tools (protocol `agent.workflows.*`): it lists and reads workflows, makes and changes them, runs
 * them and reads how their runs went. Each answer is in words for the bot. What makes the computer act on its own waits
 * for the person's Allow in the bot's chat: a new workflow, new steps or a new schedule, turning one on, and a real run.
 * A new name, turning one off and a dry run don't. A bot answering as a workflow's step can't make, change or run one.
 */
import { AgentWorkflowStepSchema, WORKFLOW_OUTPUT_MAX, newId, type MethodParams, type MethodResult, type Workflow, type WorkflowRun, type WorkflowStep, type WorkflowTrigger } from '@appubot/protocol';
import { cronToHuman, workflowStepProblem } from '@appubot/chat-core';
import type { AgentContext } from '../auth';
import type { CoreCtx } from '../context';
import { RpcError } from '../util';
import { t } from '../i18n';

/** a step's text on the Allow card and in a run's account, at most */
const CARD_TEXT = 140;
const RUN_TEXT = 600;

const clip = (s: string, n: number): string => { const one = s.replace(/\s+/g, ' ').trim(); return one.length > n ? `${one.slice(0, n - 1)}…` : one; };
const whenOf = (tr: WorkflowTrigger): string => (tr.kind === 'schedule' ? cronToHuman(tr.cron) : t('main.agentBridge.byHand'));
const triggerOf = (schedule: string | null): WorkflowTrigger => (schedule === null ? { kind: 'manual' } : { kind: 'schedule', cron: schedule.trim() });
const sameSteps = (a: readonly WorkflowStep[], b: readonly WorkflowStep[]): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameTrigger = (a: WorkflowTrigger, b: WorkflowTrigger): boolean => (a.kind === 'schedule' ? b.kind === 'schedule' && a.cron.trim() === b.cron.trim() : b.kind === 'manual');
const took = (ms: number): string => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

export class WorkflowTools {
  constructor(private ctx: CoreCtx) {}

  private botName = (id: string): string | undefined => this.ctx.s.bots.get(id)?.name;

  private workflow(id: string): Workflow {
    const w = this.ctx.s.workflows.list().find((x) => x.id === id);
    if (!w) throw new RpcError('not_found', `No workflow ${id}. list_workflows shows them.`);
    return w;
  }

  /** A workflow's step can't make more work for the computer on its own. */
  private notInStep(a: AgentContext): void {
    if (this.ctx.s.threads.get(a.threadId)?.workflow) throw new RpcError('forbidden', "You're answering as a step of a workflow, which can't make, change or run workflows. Say what should change in your reply instead.");
  }

  /** The bot's steps as saved: each with an id (its own when it gave one), an ask step's bot by id or name, the caller's by default. */
  private steps(a: AgentContext, given: MethodParams<'agent.workflows.create'>['steps']): WorkflowStep[] {
    const bots = this.ctx.s.bots.list();
    return AgentWorkflowStepSchema.array().parse(given).map((s) => {
      const id = s.id ?? newId('wfs');
      if (s.kind !== 'ask') return { ...s, id };
      const ref = s.botId ?? a.botId;
      const bot = bots.find((b) => b.id === ref) ?? bots.find((b) => b.name.toLowerCase() === ref.trim().toLowerCase());
      if (!bot) throw new RpcError('not_found', `No bot ${ref}. list_bots shows them.`);
      return { ...s, id, botId: bot.id };
    });
  }

  private stepLine(s: WorkflowStep, i: number): string {
    const n = i + 1;
    switch (s.kind) {
      case 'ask': return t('main.agentBridge.wfAsk', { n, bot: this.botName(s.botId) ?? s.botId, text: clip(s.prompt, CARD_TEXT) });
      case 'approval': return t('main.agentBridge.wfApproval', { n, text: clip(s.question, CARD_TEXT) });
      case 'notify': return t('main.agentBridge.wfNotify', { n, text: clip(s.text, CARD_TEXT) });
      case 'wait': return t('main.agentBridge.wfWait', { n, minutes: s.minutes });
    }
  }

  private async allow(a: AgentContext, lines: string[], what: string): Promise<void> {
    await this.ctx.s.agentBridge.allow(a, lines.join('\n'), what);
  }

  private line(w: Workflow): string {
    const last = w.lastRun ? `, last run #${w.lastRun.number} ${w.lastRun.dryRun ? 'dry run ' : ''}${w.lastRun.status}` : '';
    const next = w.nextRunAt ? `, next ${new Date(w.nextRunAt).toLocaleString()}` : '';
    return `- ${w.name} (id ${w.id}): ${whenOf(w.trigger)}${w.trigger.kind === 'schedule' ? ` [${w.trigger.cron}]` : ''}, ${w.enabled ? 'on' : 'off'}, ${w.steps.length} step${w.steps.length === 1 ? '' : 's'}${last}${next}`;
  }

  list(): MethodResult<'agent.workflows.list'> {
    const l = this.ctx.s.workflows.list();
    return { text: l.length ? l.map((w) => this.line(w)).join('\n') : 'No workflows yet.' };
  }

  get(id: string): MethodResult<'agent.workflows.get'> {
    const w = this.workflow(id);
    const bots = [...new Set(w.steps.flatMap((s) => (s.kind === 'ask' ? [s.botId] : [])))].map((b) => `${this.botName(b) ?? '(a bot that is gone)'} = ${b}`);
    const problems = w.steps.flatMap((s, i) => { const p = workflowStepProblem(s, i, this.botName); return p ? [`Step ${i + 1} can't run: ${p}`] : []; });
    const json = JSON.stringify({ name: w.name, schedule: w.trigger.kind === 'schedule' ? w.trigger.cron : null, enabled: w.enabled, steps: w.steps }, null, 2);
    return { text: [this.line(w), ...(bots.length ? [`Bots: ${bots.join(', ')}`] : []), ...problems, json].join('\n') };
  }

  async create(a: AgentContext, p: MethodParams<'agent.workflows.create'>): Promise<MethodResult<'agent.workflows.create'>> {
    this.notInStep(a);
    const name = p.name.trim();
    const steps = this.steps(a, p.steps);
    const trigger = triggerOf(p.schedule ?? null);
    const off = p.enabled === false;
    const me = this.ctx.s.bots.require(a.botId).name;
    await this.allow(a, [
      t('main.agentBridge.newWorkflow', { name: me, workflow: name }), '',
      `${t('main.agentBridge.label.when')}: ${whenOf(trigger)}${off ? ` (${t('main.agentBridge.off')})` : ''}`,
      ...steps.map((s, i) => this.stepLine(s, i)),
    ], `the workflow ${name} was not made`);
    const w = this.ctx.s.workflows.create({ name, trigger, steps, ...(off ? { enabled: false } : {}) });
    return { id: w.id, text: `Made:\n${this.line(w)}` };
  }

  async update(a: AgentContext, id: string, patch: MethodParams<'agent.workflows.update'>['patch']): Promise<MethodResult<'agent.workflows.update'>> {
    this.notInStep(a);
    const w = this.workflow(id);
    const steps = patch.steps ? this.steps(a, patch.steps) : undefined;
    const trigger = patch.schedule !== undefined ? triggerOf(patch.schedule) : undefined;
    const lines: string[] = [];
    if (steps && !sameSteps(steps, w.steps)) lines.push(`${t('main.agentBridge.label.steps')}:`, ...steps.map((s, i) => this.stepLine(s, i)));
    if (trigger && !sameTrigger(trigger, w.trigger)) lines.push(`${t('main.agentBridge.label.when')}: ${whenOf(trigger)} ${t('main.agentBridge.was', { was: whenOf(w.trigger) })}`);
    if (patch.enabled === true && !w.enabled) lines.push(`${t('main.agentBridge.label.turnedOn')}: ${t('main.agentBridge.on')} ${t('main.agentBridge.was', { was: t('main.agentBridge.off') })}`);
    if (lines.length) {
      const me = this.ctx.s.bots.require(a.botId).name;
      await this.allow(a, [t('main.agentBridge.changeWorkflow', { name: me, workflow: w.name }), '', ...lines], `the workflow ${w.name} was not changed`);
    }
    const next = this.ctx.s.workflows.update(id, {
      ...(patch.name !== undefined ? { name: patch.name } : {}), ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      ...(steps ? { steps } : {}), ...(trigger ? { trigger } : {}),
    });
    return { id: next.id, text: `Updated:\n${this.line(next)}` };
  }

  async run(a: AgentContext, p: MethodParams<'agent.workflows.run'>): Promise<MethodResult<'agent.workflows.run'>> {
    const w = this.workflow(p.id);
    const input = p.input?.trim() || undefined;
    if (p.dryRun) {
      const r = this.ctx.s.workflows.run(w.id, { dryRun: true, ...(input ? { input } : {}) });
      return { runId: r.id, text: `Dry run #${r.number} of ${w.name}: nothing was asked or sent.\n${this.account(r)}` };
    }
    this.notInStep(a);
    if (!w.steps.length) throw new RpcError('invalid_params', t('main.workflows.noSteps'));
    const me = this.ctx.s.bots.require(a.botId).name;
    await this.allow(a, [
      t('main.agentBridge.runWorkflow', { name: me, workflow: w.name }), '',
      ...(input ? [`${t('main.agentBridge.label.input')}: ${clip(input, CARD_TEXT)}`] : []),
      ...w.steps.map((s, i) => this.stepLine(s, i)),
    ], `the workflow ${w.name} did not run`);
    const r = this.ctx.s.workflows.run(w.id, input ? { input } : {});
    const ahead = this.ctx.s.workflows.runs(w.id).filter((x) => x.id !== r.id && x.number < r.number && (x.status === 'queued' || x.status === 'running' || x.status === 'waiting')).length;
    return { runId: r.id, text: `${r.status === 'queued' ? `Run #${r.number} of ${w.name} waits its turn (${ahead} ahead).` : `Run #${r.number} of ${w.name} started.`} list_workflow_runs shows how it goes.` };
  }

  runs(id: string, limit = 3): MethodResult<'agent.workflows.runs'> {
    const w = this.workflow(id);
    const runs = this.ctx.s.workflows.runs(w.id, limit);
    return { text: runs.length ? runs.map((r) => this.account(r)).join('\n\n') : `${w.name} hasn't run yet.` };
  }

  /** A run in words: how it stands, then each step's text sent, its result and its error. */
  private account(r: WorkflowRun): string {
    const by = r.dryRun ? 'dry run' : r.trigger === 'schedule' ? 'on its schedule' : 'by hand';
    const head = [`#${r.number} ${r.status} (${by})`, r.startedAt ? `started ${new Date(r.startedAt).toLocaleString()}` : null,
      r.startedAt && r.endedAt ? `took ${took(r.endedAt - r.startedAt)}` : null,
      r.tokens ? `${r.tokens.input} tokens in, ${r.tokens.output} out` : null].filter(Boolean).join(', ');
    const steps = r.steps.map((s, i) => {
      const sr = r.stepRuns[i];
      if (!sr) return null;
      const tries = sr.attempts.length > 1 ? `, ${sr.attempts.length} tries` : '';
      const error = sr.attempts.at(-1)?.error;
      const label = s.name ?? (s.kind === 'ask' ? `ask ${this.botName(s.botId) ?? s.botId}` : s.kind);
      const out = [`  ${i + 1}. ${label}: ${sr.status}${sr.answer ? ` (${sr.answer})` : ''}${tries}`];
      if (sr.sent) out.push(`     sent: ${clip(sr.sent, RUN_TEXT)}`);
      if (sr.output) out.push(`     result: ${clip(sr.output.slice(0, WORKFLOW_OUTPUT_MAX), RUN_TEXT)}`);
      if (error && sr.status === 'failed') out.push(`     error: ${error}`);
      return out.join('\n');
    }).filter(Boolean);
    return [head, ...(r.error ? [`error: ${r.error}`] : []), ...steps].join('\n');
  }
}
